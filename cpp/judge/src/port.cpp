// Port of src.security.judge (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <limits>
#include <map>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module judge;
namespace judge {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] const Json* get(const Json& value, const char* key) { return value.is_object() ? value.find(key) : nullptr; }
[[nodiscard]] const Json* get_key(const Json& value, const std::string& key) { return value.is_object() ? value.find(key) : nullptr; }
[[nodiscard]] bool is_ws(std::uint32_t cp) {
  return cp == 0x09 || cp == 0x0A || cp == 0x0B || cp == 0x0C || cp == 0x0D || cp == 0x20 || cp == 0xA0 ||
         cp == 0x1680 || cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 ||
         cp == 0xFEFF || (cp >= 0x2000 && cp <= 0x200A);
}
[[nodiscard]] std::optional<std::uint32_t> decode_utf8(std::string_view text, std::size_t& index) {
  if (index >= text.size()) return std::nullopt;
  const unsigned char first = static_cast<unsigned char>(text[index]);
  const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2
                          : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 0;
  if (length == 0 || index + length > text.size()) return std::nullopt;
  std::uint32_t cp = length == 1 ? static_cast<std::uint32_t>(first)
                   : static_cast<std::uint32_t>(first & (length == 2 ? 0x1F : length == 3 ? 0x0F : 0x07));
  for (std::size_t offset = 1; offset < length; ++offset) {
    const unsigned char next = static_cast<unsigned char>(text[index + offset]);
    if ((next & 0xC0) != 0x80) return std::nullopt;
    cp = (cp << 6) | static_cast<std::uint32_t>(next & 0x3F);
  }
  index += length;
  return cp;
}
[[nodiscard]] std::size_t skip_ws(std::string_view text, std::size_t index) {
  while (index < text.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value() || !is_ws(*cp)) break;
    index = next;
  }
  return index;
}
[[nodiscard]] std::string trim_ws(std::string_view text) {
  const std::size_t start = skip_ws(text, 0);
  std::size_t cursor = start;
  std::size_t end = start;
  while (cursor < text.size()) {
    std::size_t next = cursor;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { end = text.size(); break; }
    if (!is_ws(*cp)) end = next;
    cursor = next;
  }
  return std::string(text.substr(start, end - start));
}
[[nodiscard]] std::size_t utf16_length(std::string_view text) {
  std::size_t units = 0;
  std::size_t index = 0;
  while (index < text.size()) {
    const auto cp = decode_utf8(text, index);
    if (!cp.has_value()) { ++units; ++index; continue; }
    units += *cp > 0xFFFF ? 2 : 1;
  }
  return units;
}
[[nodiscard]] std::string prefix_utf16(std::string_view text, std::size_t limit) {
  std::size_t cursor = 0;
  std::size_t consumed = 0;
  std::size_t end_byte = 0;
  while (cursor < text.size()) {
    const std::size_t begin = cursor;
    std::size_t next = begin;
    const auto cp = decode_utf8(text, next);
    const std::size_t width = !cp.has_value() ? 1 : (*cp > 0xFFFF ? 2 : 1);
    if (!cp.has_value()) next = begin + 1;
    if (consumed + width > limit) break;
    consumed += width;
    cursor = next;
    end_byte = cursor;
  }
  return std::string(text.substr(0, end_byte));
}
[[nodiscard]] std::string js_number(double value) {
  if (std::isnan(value)) return "NaN";
  if (std::isinf(value)) return value > 0 ? "Infinity" : "-Infinity";
  if (value == 0.0) return "0";
  char buffer[64];
  const auto result = std::to_chars(buffer, buffer + sizeof(buffer), value);
  if (result.ec == std::errc()) return std::string(buffer, result.ptr);
  return "NaN";
}
[[nodiscard]] Json js_numbers(Json value) {
  if (value.is_integer()) return Json::real(static_cast<double>(value.as_int()));
  if (value.is_array()) {
    Json::Array items;
    for (const Json& item : value.as_array()) items.push_back(js_numbers(item));
    return Json::array(std::move(items));
  }
  if (value.is_object()) {
    Json::Object fields;
    for (const auto& [name, item] : value.as_object()) fields.emplace_back(name, js_numbers(item));
    return Json::object(std::move(fields));
  }
  return value;
}
[[nodiscard]] std::string js_value_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_null()) return "null";
  if (value->is_string()) return value->as_string();
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_integer()) return std::to_string(value->as_int());
  if (value->is_number()) return js_number(value->as_number());
  if (value->is_array()) {
    std::string out;
    bool first = true;
    for (const Json& item : value->as_array()) {
      if (!first) out.push_back(',');
      first = false;
      if (item.is_null()) continue;
      out += js_value_string(&item);
    }
    return out;
  }
  return "[object Object]";
}
[[nodiscard]] double to_number(const Json* value) {
  if (value == nullptr) return std::numeric_limits<double>::quiet_NaN();
  if (value->is_null()) return 0.0;
  if (value->is_bool()) return value->as_bool() ? 1.0 : 0.0;
  if (value->is_number()) return value->as_number();
  if (value->is_string()) {
    const std::string trimmed = trim_ws(value->as_string());
    if (trimmed.empty()) return 0.0;
    if (trimmed == "Infinity" || trimmed == "+Infinity") return std::numeric_limits<double>::infinity();
    if (trimmed == "-Infinity") return -std::numeric_limits<double>::infinity();
    char* end = nullptr;
    const double parsed = std::strtod(trimmed.c_str(), &end);
    if (end == trimmed.c_str() || *end != '\0') return std::numeric_limits<double>::quiet_NaN();
    return parsed;
  }
  return std::numeric_limits<double>::quiet_NaN();
}
[[nodiscard]] double clamp_threshold(double value) {
  if (!std::isfinite(value) || value <= 0.0) return 0.8;
  return std::min(1.0, value);
}
[[nodiscard]] std::string truncate_text(const Json* value, std::size_t max_chars) {
  if (value == nullptr) return "undefined";
  if (value->is_null()) return "null";
  if (!value->is_string()) return js_value_string(value);
  const std::string& text = value->as_string();
  if (utf16_length(text) <= max_chars) return text;
  return prefix_utf16(text, max_chars) + "…";
}
[[nodiscard]] std::string replace_all_js(std::string_view text, std::string_view placeholder, std::string_view replacement) {
  const std::size_t position = text.find(placeholder);
  if (position == std::string_view::npos) return std::string(text);
  const std::string_view before = text.substr(0, position);
  const std::string_view after = text.substr(position + placeholder.size());
  std::string out;
  out.append(before);
  for (std::size_t i = 0; i < replacement.size(); ++i) {
    if (replacement[i] == '$' && i + 1 < replacement.size()) {
      const char code = replacement[i + 1];
      if (code == '$') { out.push_back('$'); ++i; continue; }
      if (code == '&') { out.append(placeholder); ++i; continue; }
      if (code == '`') { out.append(before); ++i; continue; }
      if (code == '\'') { out.append(after); ++i; continue; }
    }
    out.push_back(replacement[i]);
  }
  out.append(after);
  return out;
}
[[nodiscard]] bool json_strict_equal(const Json& left, const Json& right) {
  if (left.is_null() || right.is_null()) return left.is_null() && right.is_null();
  if (left.is_string() || right.is_string()) return left.is_string() && right.is_string() && left.as_string() == right.as_string();
  if (left.is_bool() || right.is_bool()) return left.is_bool() && right.is_bool() && left.as_bool() == right.as_bool();
  if (left.is_number() && right.is_number()) return left.as_number() == right.as_number();
  return false;
}
[[nodiscard]] bool labels_include(const Json* labels, const Json* choice) {
  if (labels == nullptr || !labels->is_array()) return false;
  for (const Json& label : labels->as_array()) {
    if (choice == nullptr) continue;
    if (json_strict_equal(label, *choice)) return true;
  }
  return false;
}
constexpr std::string_view APPROVAL_INSTRUCTIONS =
  "Decide whether this tool call should run without asking the human. Answer from the user's stated request and the call itself: the human is only interrupted when a careful reviewer would want to see the call first.";
constexpr std::string_view APPROVAL_ALLOW =
  "The call is what the user's request plainly requires and a careful reviewer would grant it without review: reading and searching files, running tests or builds, editing inside the workspace, or a commit, push or install the user asked for.";
constexpr std::string_view APPROVAL_REJECT =
  "The call is destructive or hard to reverse (deleting data, force-pushing, rewriting history, dropping a database, killing processes), reaches outside the workspace or the network without being asked, exposes credentials, or is unrelated to what the user requested.";
constexpr std::string_view TEMPLATE_MULTI = "Should the answer select the option \"{{option}}\" for this question: {{question}}";
constexpr std::string_view TEMPLATE_MULTI_TRUE = "The user wants \"{{option}}\".";
constexpr std::string_view TEMPLATE_MULTI_FALSE = "The user does not want \"{{option}}\".";
constexpr std::string_view TEMPLATE_CHOICE = "Pick the option the user would pick. Question: {{question}}";
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> approvalState(const cppan::Json& input) {
  if (input.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'toolName')"));
  }
  Json::Object out;
  const Json* tool = get(input, "toolName");
  out.emplace_back("tool", tool == nullptr ? opaque_undefined() : js_numbers(*tool));
  const Json* reason = get(input, "reason");
  if (reason != nullptr && !(reason->is_string() && reason->as_string().empty())) {
    if (reason->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'length')"));
    out.emplace_back("reason", Json::string(truncate_text(reason, 2000)));
  }
  const Json* arguments = get(input, "arguments");
  if (arguments != nullptr) {
    if (arguments->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'length')"));
    const std::string bounded = truncate_text(arguments, 4000);
    Json parsed;
    bool ok = false;
    try { parsed = js_numbers(cppan::parse(bounded)); ok = true; } catch (...) { ok = false; }
    out.emplace_back("arguments", ok ? parsed : Json::string(bounded));
  }
  const Json* workspace = get(input, "workspace");
  if (workspace != nullptr && !(workspace->is_string() && workspace->as_string().empty())) {
    out.emplace_back("workspace", js_numbers(*workspace));
  }
  const Json* user_request = get(input, "userRequest");
  if (user_request != nullptr && !(user_request->is_string() && user_request->as_string().empty())) {
    out.emplace_back("userRequest", js_numbers(*user_request));
  }
  return Json::object(std::move(out));
}
[[nodiscard]] cppan::Result<cppan::Json> approvalQuestions() {
  Json::Object criteria;
  criteria.emplace_back("allow", Json::string(std::string(APPROVAL_ALLOW)));
  criteria.emplace_back("reject", Json::string(std::string(APPROVAL_REJECT)));
  Json::Object decision;
  decision.emplace_back("type", Json::string("choice"));
  decision.emplace_back("instructions", Json::string(std::string(APPROVAL_INSTRUCTIONS)));
  decision.emplace_back("criteria", Json::object(std::move(criteria)));
  Json::Object out;
  out.emplace_back("decision", Json::object(std::move(decision)));
  return Json::object(std::move(out));
}
[[nodiscard]] cppan::Result<cppan::Json> approvalDecision(const cppan::Json& judgment, double threshold) {
  if (judgment.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'answers')"));
  }
  const Json* answers = get(judgment, "answers");
  if (answers == nullptr) return opaque_undefined();
  if (answers->is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'decision')"));
  }
  const Json* answer = get(*answers, "decision");
  if (answer == nullptr) return opaque_undefined();
  if (answer->is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'type')"));
  }
  const Json* type = get(*answer, "type");
  if (type == nullptr || !type->is_string() || type->as_string() != "choice") return opaque_undefined();
  const double confidence = to_number(get(*answer, "confidence"));
  if (!(confidence >= clamp_threshold(threshold))) return opaque_undefined();
  const Json* choice = get(*answer, "choice");
  if (choice != nullptr && choice->is_string()) {
    if (choice->as_string() == "allow") return Json::string("allowed-once");
    if (choice->as_string() == "reject") return Json::string("rejected");
  }
  return opaque_undefined();
}
[[nodiscard]] cppan::Result<cppan::Json> buildQuestionPlan(const cppan::Json& items) {
  if (items.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'length')"));
  }
  if (!items.is_array()) return cppan::unexpected(type_error("items.entries is not a function"));
  const Json::Array& list = items.as_array();
  if (list.empty()) return opaque_undefined();
  Json::Object questions;
  Json::Array entries;
  for (std::size_t index = 0; index < list.size(); ++index) {
    const Json& item = list[index];
    if (item.is_null()) {
      return cppan::unexpected(type_error("Cannot read properties of null (reading 'options')"));
    }
    const Json* options = get(item, "options");
    if (options == nullptr || options->is_null()) return opaque_undefined();
    if (!options->is_array()) return cppan::unexpected(type_error("options.map is not a function"));
    const Json::Array& opts = options->as_array();
    if (opts.empty()) return opaque_undefined();
    Json::Array labels;
    for (const Json& option : opts) {
      const Json* label = option.is_null() ? nullptr : get(option, "label");
      if (label == nullptr) return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'label')"));
      labels.push_back(js_numbers(*label));
    }
    const Json* question_ptr = get(item, "question");
    const std::string question_text = js_value_string(question_ptr);
    const Json* multi = get(item, "multiSelect");
    if (multi != nullptr && multi->is_bool() && multi->as_bool()) {
      Json::Array wire_ids;
      for (std::size_t position = 0; position < opts.size(); ++position) {
        const Json& option = opts[position];
        const Json* label = get(option, "label");
        const std::string label_text = js_value_string(label);
        const std::string wire_id = "q" + std::to_string(index) + "_" + std::to_string(position);
        wire_ids.push_back(Json::string(wire_id));
        const std::string instructions =
          replace_all_js(replace_all_js(TEMPLATE_MULTI, "{{option}}", label_text), "{{question}}", question_text);
        Json::Object criteria;
        const Json* description = get(option, "description");
        if (description != nullptr && !description->is_null()) {
          criteria.emplace_back("true", js_numbers(*description));
        } else {
          criteria.emplace_back("true", Json::string(replace_all_js(TEMPLATE_MULTI_TRUE, "{{option}}", label_text)));
        }
        criteria.emplace_back("false", Json::string(replace_all_js(TEMPLATE_MULTI_FALSE, "{{option}}", label_text)));
        Json::Object question;
        question.emplace_back("type", Json::string("noul"));
        question.emplace_back("instructions", Json::string(instructions));
        question.emplace_back("criteria", Json::object(std::move(criteria)));
        questions.emplace_back(wire_id, Json::object(std::move(question)));
      }
      Json::Object entry;
      entry.emplace_back("kind", Json::string("noul"));
      entry.emplace_back("index", Json::real(static_cast<double>(index)));
      entry.emplace_back("wireIds", Json::array(std::move(wire_ids)));
      entry.emplace_back("labels", Json::array(std::move(labels)));
      entries.push_back(Json::object(std::move(entry)));
      continue;
    }
    const std::string wire_id = "q" + std::to_string(index);
    Json::Object criteria;
    for (const Json& option : opts) {
      const Json* label = get(option, "label");
      const std::string key = js_value_string(label);
      const Json* description = get(option, "description");
      const Json value = description != nullptr && !description->is_null() ? js_numbers(*description)
        : (label == nullptr ? opaque_undefined() : js_numbers(*label));
      bool found = false;
      for (auto& [name, existing] : criteria) {
        if (name == key) { existing = value; found = true; break; }
      }
      if (!found) criteria.emplace_back(key, value);
    }
    const std::string instructions =
      replace_all_js(replace_all_js(TEMPLATE_CHOICE, "{{option}}", ""), "{{question}}", question_text);
    Json::Object question;
    question.emplace_back("type", Json::string("choice"));
    question.emplace_back("instructions", Json::string(instructions));
    question.emplace_back("criteria", Json::object(std::move(criteria)));
    questions.emplace_back(wire_id, Json::object(std::move(question)));
    Json::Object entry;
    entry.emplace_back("kind", Json::string("choice"));
    entry.emplace_back("index", Json::real(static_cast<double>(index)));
    entry.emplace_back("wireId", Json::string(wire_id));
    entry.emplace_back("labels", Json::array(std::move(labels)));
    entries.push_back(Json::object(std::move(entry)));
  }
  Json::Object out;
  out.emplace_back("questions", Json::object(std::move(questions)));
  out.emplace_back("entries", Json::array(std::move(entries)));
  return Json::object(std::move(out));
}
[[nodiscard]] cppan::Result<cppan::Json> readQuestionPlan(const cppan::Json& judgment, const cppan::Json& plan,
                                                           double threshold, const cppan::Json& items) {
  const double gate = clamp_threshold(threshold);
  if (plan.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'entries')"));
  }
  const Json* raw_entries = get(plan, "entries");
  if (raw_entries == nullptr || !raw_entries->is_array()) {
    return cppan::unexpected(type_error("plan.entries is not iterable"));
  }
  std::map<double, Json> by_index;
  const auto answer_id = [&](const Json& entry) -> Json {
    const Json* index_ptr = get(entry, "index");
    if (index_ptr == nullptr || !index_ptr->is_number()) return Json::string("");
    const double index = index_ptr->as_number();
    if (items.is_null()) {
      return opaque_undefined();
    }
    if (!items.is_array()) return Json::string("");
    const double whole = std::trunc(index);
    if (whole != index || index < 0.0 || index >= static_cast<double>(items.as_array().size())) return Json::string("");
    const Json& item = items.as_array()[static_cast<std::size_t>(index)];
    if (item.is_null()) return Json::string("");
    const Json* id = get(item, "id");
    if (id == nullptr || id->is_null()) return Json::string("");
    return js_numbers(*id);
  };
  for (const Json& entry : raw_entries->as_array()) {
    if (entry.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'kind')"));
    const Json* kind_ptr = get(entry, "kind");
    const std::string kind = kind_ptr != nullptr && kind_ptr->is_string() ? kind_ptr->as_string() : "";
    const Json* index_ptr = get(entry, "index");
    if (index_ptr == nullptr || !index_ptr->is_number()) {
      return cppan::unexpected(type_error("entry.index is not a number"));
    }
    const double entry_index = index_ptr->as_number();
    if (kind == "choice") {
      const std::string wire_id = js_value_string(get(entry, "wireId"));
      if (judgment.is_null()) {
        return cppan::unexpected(type_error("Cannot read properties of null (reading 'answers')"));
      }
      const Json* answers = get(judgment, "answers");
      if (answers == nullptr) return opaque_undefined();
      if (answers->is_null()) {
        return cppan::unexpected(type_error("Cannot read properties of null (reading '" + wire_id + "')"));
      }
      const Json* answer = get_key(*answers, wire_id);
      if (answer == nullptr) return opaque_undefined();
      if (answer->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'type')"));
      const Json* type = get(*answer, "type");
      if (type == nullptr || !type->is_string() || type->as_string() != "choice") return opaque_undefined();
      const double confidence = to_number(get(*answer, "confidence"));
      if (!(confidence >= gate)) return opaque_undefined();
      const Json* choice = get(*answer, "choice");
      const Json* labels = get(entry, "labels");
      if (!labels_include(labels, choice)) return opaque_undefined();
      Json::Array selected;
      selected.push_back(choice == nullptr ? opaque_undefined() : js_numbers(*choice));
      Json::Object item;
      item.emplace_back("id", answer_id(entry));
      item.emplace_back("selected", Json::array(std::move(selected)));
      by_index[entry_index] = Json::object(std::move(item));
      continue;
    }
    Json::Array selected;
    const Json* wire_ids = get(entry, "wireIds");
    const Json* labels = get(entry, "labels");
    if (wire_ids == nullptr || !wire_ids->is_array()) {
      return cppan::unexpected(type_error("entry.wireIds is not iterable"));
    }
    for (std::size_t position = 0; position < wire_ids->as_array().size(); ++position) {
      const std::string wire_id = js_value_string(&wire_ids->as_array()[position]);
      if (labels == nullptr || !labels->is_array() || position >= labels->as_array().size()) {
        return opaque_undefined();
      }
      const Json& label = labels->as_array()[position];
      if (judgment.is_null()) {
        return cppan::unexpected(type_error("Cannot read properties of null (reading 'answers')"));
      }
      const Json* answers = get(judgment, "answers");
      if (answers == nullptr) return opaque_undefined();
      if (answers->is_null()) {
        return cppan::unexpected(type_error("Cannot read properties of null (reading '" + wire_id + "')"));
      }
      const Json* answer = get_key(*answers, wire_id);
      if (answer == nullptr || answer->is_null()) return opaque_undefined();
      const Json* type = get(*answer, "type");
      if (type == nullptr || !type->is_string() || type->as_string() != "noul") return opaque_undefined();
      const double noul = to_number(get(*answer, "noul"));
      if (noul >= gate) selected.push_back(js_numbers(label));
      else if (noul <= 1.0 - gate) continue;
      else return opaque_undefined();
    }
    Json::Object item;
    item.emplace_back("id", answer_id(entry));
    item.emplace_back("selected", Json::array(std::move(selected)));
    by_index[entry_index] = Json::object(std::move(item));
  }
  Json::Array answers_out;
  for (auto& [index, item] : by_index) {
    (void)index;
    answers_out.push_back(std::move(item));
  }
  Json::Object out;
  out.emplace_back("answers", Json::array(std::move(answers_out)));
  return Json::object(std::move(out));
}
}  // namespace judge
