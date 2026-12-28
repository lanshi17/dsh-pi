// Port of src.shared.config.config (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <limits>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module config;
namespace config {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] cppan::PortError plain_error(std::string m) { return cppan::PortError{"Error", std::move(m)}; }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] const Json* field(const Json& value, const char* key) {
  return value.is_object() ? value.find(key) : nullptr;
}
[[nodiscard]] std::optional<char32_t> next_cp(std::string_view text, std::size_t& index) {
  if (index >= text.size()) return std::nullopt;
  const unsigned char first = static_cast<unsigned char>(text[index]);
  const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2 : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 0;
  if (length == 0 || index + length > text.size()) { ++index; return static_cast<char32_t>(first); }
  char32_t cp = length == 1 ? static_cast<char32_t>(first) : static_cast<char32_t>(first & (length == 2 ? 0x1F : length == 3 ? 0x0F : 0x07));
  for (std::size_t off = 0; off < length; ++off) {
    const unsigned char next = static_cast<unsigned char>(text[index + off]);
    if (off > 0 && (next & 0xC0) != 0x80) { ++index; return static_cast<char32_t>(first); }
    if (off > 0) cp = (cp << 6) | static_cast<char32_t>(next & 0x3F);
  }
  index += length;
  return cp;
}
[[nodiscard]] std::string js_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_string()) return value->as_string();
  if (value->is_number()) {
    char buffer[64];
    const auto result = std::to_chars(buffer, buffer + sizeof(buffer), value->as_number());
    return result.ec == std::errc() ? std::string(buffer, result.ptr) : "NaN";
  }
  if (value->is_array()) {
    std::string out;
    for (std::size_t i = 0; i < value->as_array().size(); ++i) {
      if (i != 0) out.push_back(',');
      const Json& item = value->as_array()[i];
      if (item.is_null()) continue;
      out += js_string(&item);
    }
    return out;
  }
  return "[object Object]";
}
struct Primitive {
  bool is_string = false;
  std::string text;
  double number = std::numeric_limits<double>::quiet_NaN();
};
[[nodiscard]] Primitive to_primitive(const Json* value) {
  Primitive out;
  if (value == nullptr) return out;
  if (value->is_null()) { out.number = 0.0; return out; }
  if (value->is_bool()) { out.number = value->as_bool() ? 1.0 : 0.0; return out; }
  if (value->is_number()) { out.number = value->as_number(); return out; }
  if (value->is_string()) {
    out.is_string = true;
    out.text = value->as_string();
    return out;
  }
  out.is_string = true;
  out.text = value->is_array() ? js_string(value) : "[object Object]";
  return out;
}
[[nodiscard]] double string_to_number(const std::string& text) {
  std::size_t start = 0, end = text.size();
  auto ws = [](char ch) { return ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' || ch == '\v' || ch == '\f'; };
  while (start < end && ws(text[start])) ++start;
  while (end > start && ws(text[end - 1])) --end;
  const std::string trimmed = text.substr(start, end - start);
  if (trimmed.empty()) return 0.0;
  char* finish = nullptr;
  const double parsed = std::strtod(trimmed.c_str(), &finish);
  if (finish != nullptr && *finish == '\0') return parsed;
  return std::numeric_limits<double>::quiet_NaN();
}
[[nodiscard]] bool relational_gt(const Json* a, const Json* b) {
  const Primitive left = to_primitive(a);
  const Primitive right = to_primitive(b);
  if (left.is_string && right.is_string) return left.text > right.text;
  const double l = left.is_string ? string_to_number(left.text) : left.number;
  const double r = right.is_string ? string_to_number(right.text) : right.number;
  return l > r;
}
[[nodiscard]] bool relational_ge(const Json* a, const Json* b) {
  const Primitive left = to_primitive(a);
  const Primitive right = to_primitive(b);
  if (left.is_string && right.is_string) return left.text >= right.text;
  const double l = left.is_string ? string_to_number(left.text) : left.number;
  const double r = right.is_string ? string_to_number(right.text) : right.number;
  return l >= r;
}
[[nodiscard]] bool is_positive_integer(const Json* value) {
  if (value == nullptr || !value->is_number()) return false;
  const double number = value->as_number();
  return std::isfinite(number) && std::trunc(number) == number && number > 0.0;
}
[[nodiscard]] std::vector<std::string> entry_issues(const Json& group, const char* label) {
  std::vector<std::string> issues;
  auto record = [&](const std::string& name, const Json* value) {
    if (!is_positive_integer(value)) {
      issues.push_back(std::string("swarm.") + label + "." + name + " must be a positive integer");
    }
  };
  if (group.is_object()) {
    for (const auto& [key, value] : group.as_object()) record(key, &value);
  } else if (group.is_array()) {
    for (std::size_t i = 0; i < group.as_array().size(); ++i) {
      record(std::to_string(i), &group.as_array()[i]);
    }
  } else if (group.is_string()) {
    const std::string& text = group.as_string();
    std::size_t index = 0, position = 0;
    while (index < text.size()) {
      const auto cp = next_cp(text, index);
      if (!cp.has_value()) break;
      issues.push_back(std::string("swarm.") + label + "." + std::to_string(position) + " must be a positive integer");
      ++position;
    }
  }
  return issues;
}
[[nodiscard]] std::vector<std::string> collect_issues(const Json& config) {
  std::vector<std::string> issues;
  if (config.is_null()) throw type_error("Cannot read properties of null (reading 'initialConcurrency')");
  const Json* initial = field(config, "initialConcurrency");
  const Json* max_active = field(config, "maxActiveAgents");
  if (relational_gt(initial, max_active)) {
    issues.push_back("swarm.initialConcurrency (" + js_string(initial) + ") exceeds swarm.maxActiveAgents (" + js_string(max_active) + ")");
  }
  const Json* headroom = field(config, "headroomMiB");
  const Json* budget = field(config, "memoryBudgetMiB");
  if (relational_ge(headroom, budget)) {
    issues.push_back("swarm.headroomMiB (" + js_string(headroom) + ") must be smaller than swarm.memoryBudgetMiB (" + js_string(budget) + ")");
  }
  for (const char* name : {"initialConcurrency", "maxActiveAgents", "readyQueueSize", "memoryBudgetMiB", "headroomMiB"}) {
    if (!is_positive_integer(field(config, name))) {
      issues.push_back(std::string("swarm.") + name + " must be a positive integer");
    }
  }
  for (const char* label : {"pools", "buffers"}) {
    const Json* group = field(config, label);
    if (group == nullptr || group->is_null()) {
      throw type_error("Cannot convert undefined or null to object");
    }
    for (std::string& issue : entry_issues(*group, label)) issues.push_back(std::move(issue));
  }
  return issues;
}
}  // namespace
[[nodiscard]] cppan::Result<std::vector<std::string>> swarmConfigIssues(const cppan::Json& config) {
  try {
    return collect_issues(config);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
[[nodiscard]] cppan::Result<cppan::Json> assertSwarmConfig(const cppan::Json& config) {
  try {
    const std::vector<std::string> issues = collect_issues(config);
    if (!issues.empty()) {
      std::string message = "Invalid swarm config: ";
      for (std::size_t i = 0; i < issues.size(); ++i) {
        if (i != 0) message += "; ";
        message += issues[i];
      }
      return cppan::unexpected(plain_error(std::move(message)));
    }
    return opaque_undefined();
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
}  // namespace config
