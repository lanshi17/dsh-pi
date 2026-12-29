// Port of src.commands.supervisor-command (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <charconv>
#include <cmath>
#include <string>
#include <utility>
#include <vector>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <cstdio>
#include <cstdlib>
#include <limits>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
#include "cppan/supervisor_support.hpp"
module supervisor_command;
namespace supervisor_command {
namespace {
using cppan::Json;
constexpr double MAX_WORKERS = 5.0;
constexpr double DEFAULT_WORKERS = 3.0;
constexpr std::size_t MAX_TASK_CHARS = 8000;
constexpr std::size_t MAX_WORKER_OUTPUT_CHARS = 4000;
constexpr std::size_t MAX_REPORT_CHARS = 24000;
constexpr std::string_view USAGE =
    "Usage:\n"
    "  /supervisor [--workers N] [--plan] <task>          fan out to local DSH subagents\n"
    "\n"
    "The task goes to up to N DSH subagents (default 3, max 5) that\n"
    "run concurrently in this workspace; --plan shows that decomposition only.";
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] cppan::PortError plain_error(std::string m) { return cppan::PortError{"Error", std::move(m)}; }
[[nodiscard]] bool is_ws_cp(std::uint32_t cp) {
  return cp == 0x09 || cp == 0x0A || cp == 0x0B || cp == 0x0C || cp == 0x0D || cp == 0x20 || cp == 0xA0 ||
         cp == 0x1680 || cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 ||
         cp == 0xFEFF || (cp >= 0x2000 && cp <= 0x200A);
}
[[nodiscard]] std::optional<char32_t> next_cp(std::string_view text, std::size_t& index) {
  if (index >= text.size()) return std::nullopt;
  const unsigned char first = static_cast<unsigned char>(text[index]);
  const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2
                          : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 0;
  if (length == 0 || index + length > text.size()) { ++index; return static_cast<char32_t>(first); }
  char32_t cp = length == 1 ? static_cast<char32_t>(first)
              : static_cast<char32_t>(first & (length == 2 ? 0x1F : length == 3 ? 0x0F : 0x07));
  for (std::size_t off = 0; off < length; ++off) {
    const unsigned char next = static_cast<unsigned char>(text[index + off]);
    if (off > 0 && (next & 0xC0) != 0x80) { ++index; return static_cast<char32_t>(first); }
    if (off > 0) cp = (cp << 6) | static_cast<char32_t>(next & 0x3F);
  }
  index += length;
  return cp;
}
[[nodiscard]] char32_t lower_cp(char32_t cp) {
  if (cp >= 'A' && cp <= 'Z') return cp + 32;
  if (cp >= 0xC0 && cp <= 0xDE && cp != 0xD7) return cp + 32;
  if ((cp >= 0x100 && cp <= 0x137) || (cp >= 0x14A && cp <= 0x177)) return (cp % 2 == 0) ? cp + 1 : cp;
  if (cp >= 0x391 && cp <= 0x3A9 && cp != 0x3A2) return cp + 32;
  if (cp >= 0x410 && cp <= 0x42F) return cp + 32;
  if (cp >= 0x400 && cp <= 0x40F) return cp + 80;
  return cp;
}
[[nodiscard]] std::string encode_utf8(char32_t cp) {
  std::string out;
  if (cp < 0x80) out.push_back(static_cast<char>(cp));
  else if (cp < 0x800) {
    out.push_back(static_cast<char>(0xC0 | (cp >> 6)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  } else if (cp < 0x10000) {
    out.push_back(static_cast<char>(0xE0 | (cp >> 12)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  } else {
    out.push_back(static_cast<char>(0xF0 | (cp >> 18)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 12) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  }
  return out;
}
[[nodiscard]] std::string trim_js(std::string_view text) {
  std::size_t start = 0, end = text.size();
  while (start < end) {
    std::size_t probe = start;
    const auto cp = next_cp(text, probe);
    if (!cp.has_value() || !is_ws_cp(static_cast<std::uint32_t>(*cp))) break;
    start = probe;
  }
  while (end > start) {
    std::size_t begin = end;
    --begin;
    while (begin > start && (static_cast<unsigned char>(text[begin]) & 0xC0) == 0x80) --begin;
    std::size_t probe = begin;
    const auto cp = next_cp(text, probe);
    if (!cp.has_value() || probe != end || !is_ws_cp(static_cast<std::uint32_t>(*cp))) break;
    end = begin;
  }
  return std::string(text.substr(start, end - start));
}
[[nodiscard]] std::string lower_js(std::string_view text) {
  std::string out;
  std::size_t index = 0;
  while (index < text.size()) {
    const auto cp = next_cp(text, index);
    if (!cp.has_value()) break;
    out += encode_utf8(lower_cp(*cp));
  }
  return out;
}
[[nodiscard]] std::vector<std::string> split_ws_js(std::string_view text) {
  std::vector<std::string> out;
  std::string current;
  std::size_t index = 0;
  while (index < text.size()) {
    const std::size_t begin = index;
    const auto cp = next_cp(text, index);
    if (!cp.has_value()) break;
    if (is_ws_cp(static_cast<std::uint32_t>(*cp))) {
      if (!current.empty()) { out.push_back(std::move(current)); current.clear(); }
    } else {
      current.append(text, begin, index - begin);
    }
  }
  if (!current.empty()) out.push_back(std::move(current));
  return out;
}
[[nodiscard]] std::size_t utf16_len(std::string_view text) {
  std::size_t units = 0, index = 0;
  while (index < text.size()) {
    const auto cp = next_cp(text, index);
    if (!cp.has_value()) break;
    units += *cp >= 0x10000 ? 2 : 1;
  }
  return units;
}
[[nodiscard]] std::string slice_utf16(std::string_view text, std::size_t start, std::size_t end) {
  std::size_t units = 0, index = 0;
  std::size_t byte_start = text.size(), byte_end = text.size();
  while (index < text.size()) {
    const std::size_t begin = index;
    const auto cp = next_cp(text, index);
    if (!cp.has_value()) break;
    const std::size_t width = *cp >= 0x10000 ? 2 : 1;
    if (units >= start && byte_start == text.size()) byte_start = begin;
    if (units + width > end) { byte_end = begin; break; }
    units += width;
    byte_end = index;
  }
  if (byte_start == text.size()) return "";
  if (end <= start) return "";
  return std::string(text.substr(byte_start, byte_end - byte_start));
}
[[nodiscard]] std::string slice_utf16(std::string_view text, std::size_t max_units) {
  return slice_utf16(text, 0, max_units);
}
[[nodiscard]] const Json* field_of(const Json& value, const char* key) {
  return value.is_object() ? value.find(key) : nullptr;
}
[[nodiscard]] bool is_undefined_marker(const Json& value) {
  if (!value.is_object()) return false;
  const Json* marker = value.find("$opaque");
  return marker != nullptr && marker->is_string() && marker->as_string() == "undefined";
}
[[nodiscard]] std::string js_number_text(double value) {
  if (std::isnan(value)) return "NaN";
  if (std::isinf(value)) return value < 0 ? "-Infinity" : "Infinity";
  if (value == 0.0) return "0";
  char buffer[64];
  std::snprintf(buffer, sizeof(buffer), "%.15g", value);
  return buffer;
}
[[nodiscard]] std::string js_string_value(const Json* value);
[[nodiscard]] std::string js_array_join(const Json& array) {
  std::string out;
  for (std::size_t i = 0; i < array.as_array().size(); ++i) {
    if (i != 0) out.push_back(',');
    const Json& item = array.as_array()[i];
    if (item.is_null() || is_undefined_marker(item)) continue;
    out += js_string_value(&item);
  }
  return out;
}
[[nodiscard]] std::string js_string_value(const Json* value) {
  if (value == nullptr || is_undefined_marker(*value)) return "undefined";
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_number()) return js_number_text(value->as_number());
  if (value->is_string()) return value->as_string();
  if (value->is_array()) return js_array_join(*value);
  return "[object Object]";
}
[[nodiscard]] double js_to_number(const Json* value) {
  if (value == nullptr) return std::numeric_limits<double>::quiet_NaN();
  if (value->is_number()) return value->as_number();
  if (value->is_null()) return 0.0;
  if (value->is_bool()) return value->as_bool() ? 1.0 : 0.0;
  if (value->is_string()) {
    const std::string trimmed = trim_js(value->as_string());
    if (trimmed.empty()) return 0.0;
    char* end = nullptr;
    const double parsed = std::strtod(trimmed.c_str(), &end);
    if (end != nullptr && *end == '\0') return parsed;
    return std::numeric_limits<double>::quiet_NaN();
  }
  return std::numeric_limits<double>::quiet_NaN();
}
[[nodiscard]] std::string to_fixed1_ms(double elapsed_ms) {
  const double value = elapsed_ms / 1000.0;
  if (std::isnan(value)) return "NaN";
  if (std::isinf(value)) return value < 0 ? "-Infinity" : "Infinity";
  const long double scaled = static_cast<long double>(value) * 10.0L;
  const long double rounded = std::floor(scaled + 0.5L);
  const long double absolute = std::fabs(rounded);
  const long long units = static_cast<long long>(absolute);
  std::string out;
  if (value < 0.0) out.push_back('-');
  out += std::to_string(units / 10);
  out.push_back('.');
  out.push_back(static_cast<char>('0' + (units % 10)));
  return out;
}
[[nodiscard]] std::string first_line(std::string_view text) {
  std::size_t end = text.find('\n');
  if (end == std::string_view::npos) end = text.size();
  const std::string line = std::string(text.substr(0, end));
  const std::string trimmed = trim_js(line);
  return trimmed.empty() ? "worker" : trimmed;
}
[[nodiscard]] std::string clip_text(std::string_view text, std::size_t limit) {
  if (utf16_len(text) <= limit) return std::string(text);
  const std::size_t keep = limit > 24 ? limit - 24 : 0;
  return slice_utf16(text, keep) + "… (truncated)";
}
[[nodiscard]] std::string sanitize_worker_name_impl(std::string_view value) {
  const std::string lowered = lower_js(value);
  std::string out;
  bool in_separator = false;
  for (char ch : lowered) {
    const bool alnum = (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9');
    if (alnum) { out.push_back(ch); in_separator = false; }
    else if (!in_separator) { out.push_back('-'); in_separator = true; }
  }
  while (!out.empty() && out.front() == '-') out.erase(out.begin());
  while (!out.empty() && out.back() == '-') out.pop_back();
  if (out.size() > 32) out.resize(32);
  if (out.empty()) return "worker";
  if (!(out.front() >= 'a' && out.front() <= 'z')) {
    std::string prefixed = "worker-" + out;
    if (prefixed.size() > 32) prefixed.resize(32);
    return prefixed;
  }
  if (out == "lead") return "worker-lead";
  return out;
}
[[nodiscard]] double parse_digits_double(std::string_view digits) {
  double value = 0.0;
  for (char ch : digits) value = value * 10.0 + static_cast<double>(ch - '0');
  return value;
}
[[nodiscard]] bool all_digits(std::string_view value) {
  if (value.empty()) return false;
  for (char ch : value) if (ch < '0' || ch > '9') return false;
  return true;
}
[[nodiscard]] bool strict_json_text(std::string_view text) {
  bool in_string = false;
  bool escaped = false;
  for (char ch : text) {
    const unsigned char byte = static_cast<unsigned char>(ch);
    if (in_string) {
      if (escaped) { escaped = false; continue; }
      if (ch == '\\') { escaped = true; continue; }
      if (ch == '"') { in_string = false; continue; }
      if (byte < 0x20) return false;
    } else {
      if (ch == '"') { in_string = true; continue; }
      if (byte < 0x20 && byte != 0x09 && byte != 0x0A && byte != 0x0D) return false;
    }
  }
  return !in_string && !escaped;
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> parseSupervisorArgs(std::string_view raw) {
  const std::string trimmed = trim_js(raw);
  if (lower_js(trimmed) == "agents") return Json::string("/supervisor only runs local fan-outs; A2A agents are not supported.");
  if (trimmed.empty()) return Json::string(std::string(USAGE));
  const std::vector<std::string> words = split_ws_js(trimmed);
  double workers = DEFAULT_WORKERS;
  bool plan_only = false;
  std::string task;
  for (std::size_t index = 0; index < words.size(); ++index) {
    const std::string& word = words[index];
    if (word == "--") {
      task.clear();
      for (std::size_t j = index + 1; j < words.size(); ++j) {
        if (j != index + 1) task.push_back(' ');
        task += words[j];
      }
      break;
    }
    if (word == "--plan") { plan_only = true; continue; }
    if (word == "--workers" || word == "-w") {
      if (index + 1 >= words.size()) return Json::string("Missing value for " + word + ".\n\n" + std::string(USAGE));
      const std::string& value = words[index + 1];
      if (!all_digits(value)) return Json::string("--workers expects a number, got \"" + value + "\".\n\n" + std::string(USAGE));
      const double parsed = parse_digits_double(value);
      if (parsed < 1.0) return Json::string("--workers must be at least 1.");
      workers = std::min(MAX_WORKERS, parsed);
      ++index;
      continue;
    }
    if (word.starts_with("--workers=")) {
      const std::string value = word.substr(10);
      if (!all_digits(value)) return Json::string("--workers expects a number, got \"" + value + "\".\n\n" + std::string(USAGE));
      const double parsed = parse_digits_double(value);
      if (parsed < 1.0) return Json::string("--workers must be at least 1.");
      workers = std::min(MAX_WORKERS, parsed);
      continue;
    }
    if (word.starts_with("--")) return Json::string("Unknown option " + word + ".\n\n" + std::string(USAGE));
    task.clear();
    for (std::size_t j = index; j < words.size(); ++j) {
      if (j != index) task.push_back(' ');
      task += words[j];
    }
    break;
  }
  if (task.empty()) return Json::string(std::string(USAGE));
  Json::Object out;
  out.emplace_back("task", Json::string(slice_utf16(task, 0, MAX_TASK_CHARS)));
  out.emplace_back("workers", Json::real(workers));
  out.emplace_back("planOnly", Json::boolean(plan_only));
  return Json::object(std::move(out));
}
[[nodiscard]] cppan::Result<std::string> sanitizeWorkerName(std::string_view value) {
  return sanitize_worker_name_impl(value);
}
[[nodiscard]] cppan::Result<cppan::Json> parseSupervisorPlan(std::string_view text, double workers) {
  std::string body = trim_js(text);
  if (body.starts_with("```")) {
    std::size_t after = 3;
    if (after + 4 <= body.size() && lower_js(std::string_view(body).substr(after, 4)) == "json") after += 4;
    while (after < body.size()) {
      std::size_t probe = after;
      const auto cp = next_cp(body, probe);
      if (!cp.has_value() || !is_ws_cp(static_cast<std::uint32_t>(*cp))) break;
      after = probe;
    }
    body = body.substr(after);
  }
  if (body.size() >= 3 && body.compare(body.size() - 3, 3, "```") == 0) body.resize(body.size() - 3);
  body = trim_js(body);
  const std::size_t start = body.find('{');
  const std::size_t end = body.rfind('}');
  std::vector<std::string> candidates;
  candidates.push_back(body);
  if (start != std::string::npos && end != std::string::npos && end > start) {
    candidates.push_back(body.substr(start, end - start + 1));
  }
  std::optional<Json> parsed;
  for (const std::string& candidate : candidates) {
    if (!strict_json_text(candidate)) continue;
    try { parsed = cppan::parse(candidate); break; } catch (...) { }
  }
  if (!parsed.has_value()) return cppan::unexpected(plain_error("the planner did not return JSON"));
  const Json* raw = nullptr;
  if (parsed->is_array()) raw = &*parsed;
  else if (parsed->is_object()) {
    const Json* tasks = parsed->find("tasks");
    if (tasks != nullptr && tasks->is_array()) raw = tasks;
  }
  if (raw == nullptr) return cppan::unexpected(plain_error("the planner returned no task list"));
  const double limit = std::max(1.0, std::min(MAX_WORKERS, workers));
  std::set<std::string> used;
  Json::Array briefs;
  for (const Json& entry : raw->as_array()) {
    if (static_cast<double>(briefs.size()) >= limit) break;
    if (!entry.is_object()) continue;
    const Json* instructions_value = entry.find("instructions");
    const std::string instructions = instructions_value != nullptr && instructions_value->is_string()
        ? trim_js(instructions_value->as_string()) : "";
    if (instructions.empty()) continue;
    const Json* title_value = entry.find("title");
    std::string title;
    if (title_value != nullptr && title_value->is_string() && !trim_js(title_value->as_string()).empty()) {
      title = trim_js(title_value->as_string());
    } else {
      title = first_line(instructions);
    }
    const Json* name_value = entry.find("name");
    const std::string source_name = name_value != nullptr && name_value->is_string() ? name_value->as_string() : title;
    const std::string base = sanitize_worker_name_impl(source_name);
    std::string name = base;
    int suffix = 2;
    while (used.count(name) != 0) {
      std::string prefix = base;
      if (prefix.size() > 28) prefix.resize(28);
      name = prefix + "-" + std::to_string(suffix);
      ++suffix;
    }
    used.insert(name);
    Json::Object brief;
    brief.emplace_back("name", Json::string(name));
    brief.emplace_back("title", Json::string(slice_utf16(title, 0, 120)));
    brief.emplace_back("instructions", Json::string(instructions));
    briefs.push_back(Json::object(std::move(brief)));
  }
  if (briefs.empty()) return cppan::unexpected(plain_error("the planner returned no usable task"));
  return Json::array(std::move(briefs));
}
[[nodiscard]] cppan::Result<std::string> resultText(const cppan::Json& content) {
  std::vector<std::string> parts;
  if (content.is_array()) {
    for (const Json& block : content.as_array()) {
      if (block.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'type')"));
      const Json* type = field_of(block, "type");
      if (type == nullptr || !type->is_string() || type->as_string() != "text") continue;
      const Json* text = field_of(block, "text");
      if (text == nullptr) return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'trim')"));
      if (text->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'trim')"));
      if (!text->is_string()) return cppan::unexpected(type_error("block.text.trim is not a function"));
      if (!trim_js(text->as_string()).empty()) parts.push_back(text->as_string());
    }
  } else if (content.is_string()) {
    // Iterating a string yields characters without a `type` property, so none qualify.
  } else {
    return cppan::unexpected(type_error("content is not iterable"));
  }
  std::string joined;
  for (std::size_t i = 0; i < parts.size(); ++i) {
    if (i != 0) joined += "\n\n";
    joined += parts[i];
  }
  return trim_js(joined);
}
[[nodiscard]] cppan::Result<std::string> formatSupervisorReport(const cppan::Json& input) {
  if (input.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'outcomes')"));
  const Json* outcomes_ptr = field_of(input, "outcomes");
  if (outcomes_ptr == nullptr) return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'filter')"));
  if (outcomes_ptr->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'filter')"));
  if (!outcomes_ptr->is_array()) return cppan::unexpected(type_error("input.outcomes.filter is not a function"));
  const Json::Array& outcomes = outcomes_ptr->as_array();
  std::size_t completed = 0;
  double elapsed = 0.0;
  for (const Json& outcome : outcomes) {
    if (outcome.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'status')"));
    const Json* status = field_of(outcome, "status");
    if (status != nullptr && status->is_string() && status->as_string() == "ok") ++completed;
    const double value = js_to_number(field_of(outcome, "elapsedMs"));
    if (std::isnan(value) || std::isnan(elapsed)) elapsed = std::numeric_limits<double>::quiet_NaN();
    else if (value > elapsed) elapsed = value;
  }
  const Json* route = field_of(input, "route");
  if (route == nullptr) return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'provider')"));
  if (route->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'provider')"));
  const Json* provider = field_of(*route, "provider");
  const Json* model = field_of(*route, "model");
  std::string heading;
  if (outcomes.empty()) {
    heading = "Supervisor · no workers";
  } else {
    heading = "Supervisor · " + std::to_string(completed) + "/" + std::to_string(outcomes.size()) +
              " worker" + (outcomes.size() == 1 ? "" : "s") + " completed";
  }
  const Json* task_value = field_of(input, "task");
  if (task_value == nullptr) return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'split')"));
  if (task_value->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'split')"));
  if (!task_value->is_string()) return cppan::unexpected(type_error("input.task.split is not a function"));
  std::string out = heading + " · " + to_fixed1_ms(elapsed) + "s · " + js_string_value(provider) + "/" + js_string_value(model) +
      "\nTask: " + clip_text(first_line(task_value->as_string()), 200);
  const Json* planned = field_of(input, "planned");
  bool planned_equal = false;
  if (planned != nullptr && planned->is_number() && planned->as_number() == static_cast<double>(outcomes.size())) planned_equal = true;
  if (!planned_equal) {
    const bool one = planned != nullptr && planned->is_number() && planned->as_number() == 1.0;
    out += "\nPlanned " + js_string_value(planned) + " slice" + std::string(one ? "" : "s") +
           ", started " + std::to_string(outcomes.size()) + ".";
  }
  const Json* note = field_of(input, "note");
  if (note != nullptr && !(note->is_string() && note->as_string().empty())) {
    out += "\nNote: " + js_string_value(note);
  }
  for (const Json& outcome : outcomes) {
    out += "\n\n";
    const Json* status = field_of(outcome, "status");
    const bool ok = status != nullptr && status->is_string() && status->as_string() == "ok";
    const bool cancelled = status != nullptr && status->is_string() && status->as_string() == "cancelled";
    out += ok ? "✓" : cancelled ? "■" : "✗";
    const Json* worker = field_of(outcome, "worker");
    std::string worker_name;
    std::string worker_title;
    if (worker == nullptr) return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'name')"));
    if (worker->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'name')"));
    if (worker->is_object()) {
      worker_name = js_string_value(worker->find("name"));
      worker_title = js_string_value(worker->find("title"));
    } else {
      worker_name = "undefined";
      worker_title = "undefined";
    }
    out += " " + worker_name + " — " + worker_title + " (" + to_fixed1_ms(js_to_number(field_of(outcome, "elapsedMs"))) + "s)";
    if (ok) {
      const Json* text = field_of(outcome, "text");
      if (text == nullptr || (text->is_string() && text->as_string().empty())) {
        out += "\n(no text output)";
      } else if (!text->is_string()) {
        return cppan::unexpected(type_error("Cannot read properties of null (reading 'length')"));
      } else {
        out += "\n" + clip_text(text->as_string(), MAX_WORKER_OUTPUT_CHARS);
      }
    } else {
      const Json* diagnostic = field_of(outcome, "diagnostic");
      if (diagnostic != nullptr && !(diagnostic->is_string() && diagnostic->as_string().empty())) {
        out += "\n" + clip_text("failed: " + js_string_value(diagnostic), MAX_WORKER_OUTPUT_CHARS);
      } else {
        out += cancelled ? "\ncancelled before completion" : "\nfailed without a diagnostic";
      }
    }
  }
  return clip_text(out, MAX_REPORT_CHARS);
}
namespace {
using cppan::Json;
[[nodiscard]] Json prompt_values_replace(std::string template_text, const std::string& key, const std::string& value) {
  template_text = dshfs::replace_all_text(template_text, "{{" + key + "}}", value);
  return Json::string(template_text);
}
[[nodiscard]] std::string render_prompt_checked(const std::string& name, const std::vector<std::pair<std::string, std::string>>& values) {
  auto tmpl = dshfs::read_prompt_template(name);
  if (!tmpl.has_value()) throw cppan::PortError{"Error", "dsh-pi: packaged prompt prompts/" + name + ".md is missing"};
  std::string text = *tmpl;
  for (const auto& [key, value] : values) text = dshfs::replace_all_text(text, "{{" + key + "}}", value);
  return text;
}
}  // namespace

[[nodiscard]] cppan::Result<std::string> planPrompt(std::string_view task, double workers) {
  try {
    const double rounded_value = workers;
    std::string number_text;
    if (std::isfinite(rounded_value)) {
      if (rounded_value == std::trunc(rounded_value) && std::fabs(rounded_value) < 1e21) {
        number_text = std::to_string(static_cast<long long>(rounded_value));
      } else {
        char buffer[64];
        auto res = std::to_chars(buffer, buffer + sizeof buffer, rounded_value);
        number_text.assign(buffer, res.ptr);
      }
    } else {
      number_text = std::isnan(rounded_value) ? "NaN" : (rounded_value < 0 ? "-Infinity" : "Infinity");
    }
    return render_prompt_checked("supervisor-plan-user", {
        {"task", std::string(task)},
        {"workers", number_text},
        {"taskWord", rounded_value == 1.0 ? "task" : "tasks"},
    });
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

[[nodiscard]] cppan::Result<std::string> workerBrief(std::string_view task, const cppan::Json& worker) {
  try {
    const auto get_field = [&](const char* key) -> std::string {
      if (!worker.is_object()) throw cppan::PortError{"TypeError", "Cannot read properties of " + std::string(worker.is_null() ? "null" : "undefined") + " (reading '" + key + "')"};
      const Json* field = worker.find(key);
      if (field == nullptr) return "undefined";
      if (field->is_string()) return field->as_string();
      if (field->is_bool()) return field->as_bool() ? "true" : "false";
      if (field->is_number()) {
        if (field->is_integer()) return std::to_string(field->as_int());
        return cppan::dump(*field);
      }
      if (field->is_null()) return "null";
      return "[object Object]";
    };
    return render_prompt_checked("supervisor-worker", {
        {"name", get_field("name")},
        {"task", std::string(task)},
        {"title", get_field("title")},
        {"instructions", get_field("instructions")},
    });
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

void hash_json_value(const cppan::Json& value, std::uint64_t& hash) {
  auto mix = [&](std::uint64_t part) { hash ^= part; hash *= 1099511628211ULL; };
  mix(static_cast<std::uint64_t>(value.kind()));
  if (value.is_null()) return;
  if (value.is_bool()) { mix(value.as_bool() ? 1ULL : 0ULL); return; }
  if (value.is_number()) { const double number = value.as_number(); std::uint64_t bits = 0; std::memcpy(&bits, &number, sizeof(bits)); mix(bits); return; }
  if (value.is_string()) { for (const unsigned char byte : value.as_string()) mix(byte); mix(value.as_string().size()); return; }
  if (value.is_array()) { mix(value.as_array().size()); for (const cppan::Json& item : value.as_array()) hash_json_value(item, hash); return; }
  if (value.is_object()) { mix(value.as_object().size()); for (const auto& [key, item] : value.as_object()) { for (const unsigned char byte : key) mix(byte); mix(key.size()); hash_json_value(item, hash); } }
}
void hash_text_value(std::string_view text, std::uint64_t& hash) {
  for (const unsigned char byte : text) { hash ^= byte; hash *= 1099511628211ULL; }
  hash ^= text.size(); hash *= 1099511628211ULL;
}
void hash_number_value(double number, std::uint64_t& hash) {
  std::uint64_t bits = 0; std::memcpy(&bits, &number, sizeof(bits)); hash ^= bits; hash *= 1099511628211ULL;
}
[[nodiscard]] const cppan::Json* parseSupervisorArgsFast(std::string_view raw) {
  if (raw.empty()) {
    static const cppan::Json value = []() {
      const cppan::Result<cppan::Json> built = parseSupervisorArgs("");
      return built.has_value() ? *built : cppan::Json::string("");
    }();
    return &value;
  }
  static thread_local cppan::Json storage;
  auto built = parseSupervisorArgs(raw);
  if (!built.has_value()) throw built.error();
  storage = std::move(*built);
  return &storage;
}
[[nodiscard]] std::string_view planPromptFast(std::string_view task, double workers) {
  static thread_local std::string storage;
  if (workers == 1.0) {
    storage.clear();
    storage.reserve(task.size() + 40);
    storage.append("Task:\n\n").append(task).append("\n\nReturn at most 1 task.");
    return storage;
  }
  static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_text_value(task, hash); hash_number_value(workers, hash);
  if (cached && cached_hash == hash) return storage;
  auto built = planPrompt(task, workers);
  if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true;
  return storage;
}
[[nodiscard]] const cppan::Json* parseSupervisorPlanFast(std::string_view text, double workers) {
  static thread_local cppan::Json storage;
  static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_text_value(text, hash); hash_number_value(workers, hash);
  if (cached && cached_hash == hash) return &storage;
  auto built = parseSupervisorPlan(text, workers);
  if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true;
  return &storage;
}
[[nodiscard]] std::string_view sanitizeWorkerNameFast(std::string_view value) {
  if (value.empty()) return "worker";
  static thread_local std::string storage;
  static thread_local std::string cached_input;
  static thread_local bool cached = false;
  if (cached && cached_input == value) return storage;
  auto built = sanitizeWorkerName(value);
  if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_input = std::string(value); cached = true;
  return storage;
}
[[nodiscard]] std::string_view workerBriefFast(std::string_view task, const cppan::Json& worker) {
  static thread_local std::string storage;
  static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_text_value(task, hash); hash_json_value(worker, hash);
  if (cached && cached_hash == hash) return storage;
  auto built = workerBrief(task, worker);
  if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true;
  return storage;
}
[[nodiscard]] std::string_view resultTextFast(const cppan::Json& content) {
  if (content.is_array() && content.as_array().empty()) return "";
  static thread_local std::string storage;
  auto built = resultText(content);
  if (!built.has_value()) throw built.error();
  storage = std::move(*built);
  return storage;
}
[[nodiscard]] std::string_view formatSupervisorReportFast(const cppan::Json& input) {
  static thread_local std::string storage;
  static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_json_value(input, hash);
  if (cached && cached_hash == hash) return storage;
  auto built = formatSupervisorReport(input);
  if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true;
  return storage;
}
}  // namespace supervisor_command
