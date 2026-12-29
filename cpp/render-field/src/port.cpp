// Port of src.terminal.omp.render-field (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdlib>
#include <limits>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module render_field;
namespace render_field {
namespace {
using cppan::Json;
[[nodiscard]] std::string js_number(double value) {
  if (std::isnan(value)) return "NaN";
  if (std::isinf(value)) return value < 0 ? "-Infinity" : "Infinity";
  if (value == 0.0) return "0";
  char buffer[64];
  const auto result = std::to_chars(buffer, buffer + sizeof(buffer), value);
  return result.ec == std::errc() ? std::string(buffer, result.ptr) : "NaN";
}
[[nodiscard]] std::string js_string(const Json& value) {
  if (value.is_null()) return "null";
  if (value.is_bool()) return value.as_bool() ? "true" : "false";
  if (value.is_string()) return value.as_string();
  if (value.is_number()) return js_number(value.as_number());
  if (value.is_array()) {
    std::string out;
    for (std::size_t i = 0; i < value.as_array().size(); ++i) {
      if (i != 0) out.push_back(',');
      const Json& item = value.as_array()[i];
      if (item.is_null()) continue;
      out += js_string(item);
    }
    return out;
  }
  return "[object Object]";
}
[[nodiscard]] double string_to_number(const std::string& raw) {
  std::size_t start = 0, end = raw.size();
  while (start < end && (raw[start] == ' ' || raw[start] == '\t' || raw[start] == '\n' || raw[start] == '\r')) ++start;
  while (end > start && (raw[end - 1] == ' ' || raw[end - 1] == '\t' || raw[end - 1] == '\n' || raw[end - 1] == '\r')) --end;
  const std::string trimmed = raw.substr(start, end - start);
  if (trimmed.empty()) return 0.0;
  char* finish = nullptr;
  const double parsed = std::strtod(trimmed.c_str(), &finish);
  if (finish != nullptr && *finish == '\0') return parsed;
  return std::numeric_limits<double>::quiet_NaN();
}
[[nodiscard]] double to_number(const Json* value) {
  if (value == nullptr) return std::numeric_limits<double>::quiet_NaN();
  if (value->is_null()) return 0.0;
  if (value->is_bool()) return value->as_bool() ? 1.0 : 0.0;
  if (value->is_number()) return value->as_number();
  if (value->is_string()) return string_to_number(value->as_string());
  if (value->is_array()) return string_to_number(js_string(*value));
  return std::numeric_limits<double>::quiet_NaN();
}
[[nodiscard]] std::string describe(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_number()) return js_number(value->as_number());
  if (value->is_string()) {
    std::string out = "\"";
    for (const char ch : value->as_string()) {
      if (ch == '"') out += "\\\"";
      else if (ch == '\\') out += "\\\\";
      else if (ch == '\n') out += "\\n";
      else if (ch == '\r') out += "\\r";
      else if (ch == '\t') out += "\\t";
      else out.push_back(ch);
    }
    out.push_back('"');
    return out;
  }
  if (value->is_array()) return "an instance of Array";
  return "an instance of Object";
}
[[nodiscard]] const Json* prop(const Json& object, const char* key) {
  return object.is_object() ? object.find(key) : nullptr;
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> paintCompatField(const cppan::Json& options) {
  if (options.is_null()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "null is not an object (evaluating 'options.width')"});
  }
  const Json* raw_width = prop(options, "width");
  const double number = to_number(raw_width);
  const double truncated = std::trunc(number);
  const bool zero = !std::isnan(truncated) && truncated <= 0.0;
  if (zero) {
    Json::Object out;
    Json::Array rows;
    rows.emplace_back(Json::string(""));
    out.emplace_back("rows", Json::array(std::move(rows)));
    out.emplace_back("cursor", Json::null());
    return Json::object(std::move(out));
  }
  const Json* node = prop(options, "node");
  if (node == nullptr) {
    return cppan::unexpected(cppan::PortError{"TypeError", "undefined is not an object (evaluating 'node.props')"});
  }
  if (node->is_null()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "null is not an object (evaluating 'node.props')"});
  }
  const Json* props = prop(*node, "props");
  return cppan::unexpected(cppan::PortError{
      "TypeError",
      "node.props is not a function. (In 'node.props()', 'node.props' is " + describe(props) + ")"});
}
[[nodiscard]] const cppan::Json* paintCompatFieldFast(const cppan::Json& options) {
  if (options.is_null()) throw cppan::PortError{"TypeError", "null is not an object (evaluating 'options.width')"};
  const cppan::Json* raw_width = prop(options, "width");
  const double number = to_number(raw_width);
  const double truncated = std::trunc(number);
  if (!std::isnan(truncated) && truncated <= 0.0) {
    static const cppan::Json value = cppan::Json::object(
        {{"rows", cppan::Json::array({cppan::Json::string("")})}, {"cursor", cppan::Json::null()}});
    return &value;
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = paintCompatField(options);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
}  // namespace render_field
