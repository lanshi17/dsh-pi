// Port of src.terminal.core.tokens (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdint>
#include <limits>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module tokens;
namespace tokens {
namespace {
using cppan::Json;
[[nodiscard]] std::string number_text(double value) {
  if (!std::isfinite(value)) return std::isnan(value) ? "NaN" : value > 0 ? "Infinity" : "-Infinity";
  if (value == 0.0) return "0";
  if (std::trunc(value) == value && std::fabs(value) < 1e15) {
    return std::to_string(static_cast<std::int64_t>(value));
  }
  char buffer[64];
  std::snprintf(buffer, sizeof buffer, "%.15g", value);
  return buffer;
}
[[nodiscard]] double js_round(double value) {
  if (!std::isfinite(value)) return value;
  return std::floor(value + 0.5);
}
[[nodiscard]] std::string one_decimal(double value) {
  char buffer[64];
  std::snprintf(buffer, sizeof buffer, "%.1f", value);
  return buffer;
}
[[nodiscard]] std::string trim_one_decimal(double value) {
  std::string text = one_decimal(value);
  if (text.size() >= 2 && text.substr(text.size() - 2) == ".0") text.resize(text.size() - 2);
  return text;
}
[[nodiscard]] std::string format_tokens(double value) {
  if (value < 1000.0) return number_text(value);
  if (value < 10000.0) return one_decimal(value / 1000.0) + "k";
  if (value < 1000000.0) return number_text(js_round(value / 1000.0)) + "k";
  return one_decimal(value / 1000000.0) + "m";
}
[[nodiscard]] std::string format_compact_tokens(double value) {
  const double n = std::max(0.0, js_round(value));
  if (n < 1000.0) return number_text(n);
  if (n < 10000.0) return trim_one_decimal(n / 1000.0) + "K";
  if (n < 1000000.0) return number_text(js_round(n / 1000.0)) + "K";
  if (n < 10000000.0) return trim_one_decimal(n / 1000000.0) + "M";
  if (n < 1000000000.0) return number_text(js_round(n / 1000000.0)) + "M";
  if (n < 10000000000.0) return trim_one_decimal(n / 1000000000.0) + "B";
  return number_text(js_round(n / 1000000000.0)) + "B";
}
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
[[nodiscard]] Json opaque(std::string value) {
  return Json::object({{"$opaque", Json::string(std::move(value))}});
}
[[nodiscard]] double field_number(const Json* value, std::string_view name) {
  if (value == nullptr || !value->is_object()) return std::numeric_limits<double>::quiet_NaN();
  const Json* field = value->find(name);
  if (field == nullptr) return std::numeric_limits<double>::quiet_NaN();
  if (field->is_number()) return field->as_number();
  if (field->is_null()) return 0.0;
  if (field->is_bool()) return field->as_bool() ? 1.0 : 0.0;
  return std::numeric_limits<double>::quiet_NaN();
}
[[nodiscard]] cppan::Result<Json> cache_hit_rate(const Json& totals) {
  if (totals.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'input')"));
  if (!totals.is_object()) return opaque("NaN");
  const double input = field_number(&totals, "input");
  const double read = field_number(&totals, "cacheRead");
  const double write = field_number(&totals, "cacheWrite");
  const double billed = input + read + write;
  if (billed == 0.0) return opaque("undefined");
  const double result = js_round((read / billed) * 100.0);
  if (std::isnan(result)) return opaque("NaN");
  if (std::isinf(result)) return opaque(result > 0 ? "Infinity" : "-Infinity");
  return Json::real(result);
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> recordTokenUsage(const cppan::Json& totals, double turn, double step,
                                                        const cppan::Json& usage) {
  (void)turn;
  (void)step;
  (void)usage;
  if (totals.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'byStep')"));
  const Json* by_step = totals.is_object() ? totals.find("byStep") : nullptr;
  if (by_step == nullptr) {
    return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'get')"));
  }
  if (by_step->is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'get')"));
  }
  return cppan::unexpected(type_error("totals.byStep.get is not a function"));
}
[[nodiscard]] cppan::Result<cppan::Json> recordEventUsage(const cppan::Json& totals, const cppan::Json& event) {
  if (!event.is_object()) {
    return cppan::unexpected(type_error(event.is_null() ? "Cannot read properties of null (reading 'type')"
                                                        : "Cannot read properties of undefined (reading 'type')"));
  }
  const Json* type_field = event.find("type");
  const std::string kind = type_field != nullptr && type_field->is_string() ? type_field->as_string() : "";
  if (kind == "llm/retry-started") {
    if (totals.is_null()) {
      return cppan::unexpected(type_error("Cannot read properties of null (reading 'byStep')"));
    }
    const Json* by_step = totals.is_object() ? totals.find("byStep") : nullptr;
    if (by_step == nullptr) {
      return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'delete')"));
    }
    if (by_step->is_null()) {
      return cppan::unexpected(type_error("Cannot read properties of null (reading 'delete')"));
    }
    return cppan::unexpected(type_error("totals.byStep.delete is not a function"));
  }
  if (kind != "assistant/message" && kind != "assistant/attempt") return opaque("undefined");
  const Json* data = event.find("data");
  if (kind == "assistant/message") {
    if (data == nullptr) {
      return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'usage')"));
    }
    if (data->is_null()) {
      return cppan::unexpected(type_error("Cannot read properties of null (reading 'usage')"));
    }
    const Json* usage = data->is_object() ? data->find("usage") : nullptr;
    if (usage != nullptr) {
      const cppan::Result<Json> result = recordTokenUsage(totals, field_number(data, "turn"),
                                                         field_number(data, "step"), *usage);
      if (!result.has_value()) return cppan::unexpected(result.error());
    }
  }
  const Json* stream = data != nullptr && data->is_object() ? data->find("stream") : nullptr;
  if (stream == nullptr) {
    return cppan::unexpected(type_error(data == nullptr || data->is_null()
                                            ? "Cannot read properties of undefined (reading 'length')"
                                            : "Cannot read properties of undefined (reading 'length')"));
  }
  if (stream->is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'length')"));
  }
  return opaque("undefined");
}
[[nodiscard]] cppan::Result<cppan::Json> cacheHitRate(const cppan::Json& totals) {
  cppan::Result<Json> result = cache_hit_rate(totals);
  if (!result.has_value()) return cppan::unexpected(result.error());
  return *result;
}
[[nodiscard]] cppan::Result<cppan::Json> sessionTokens(const cppan::Json& session) {
  if (session.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'snapshotEvents')"));
  }
  return cppan::unexpected(type_error("session.snapshotEvents is not a function or its return value is not iterable"));
}
[[nodiscard]] cppan::Result<std::string> formatTokens(double value) { return format_tokens(value); }
[[nodiscard]] cppan::Result<std::string> formatCompactTokens(double value) { return format_compact_tokens(value); }
[[nodiscard]] cppan::Result<std::string> formatTokenArrow(double before, double after) {
  return format_compact_tokens(before) + " → " + format_compact_tokens(after) + " tokens";
}
[[nodiscard]] cppan::Result<std::vector<std::string>> usageLines(const cppan::Json& totals) {
  cppan::Result<Json> hit_result = cache_hit_rate(totals);
  if (!hit_result.has_value()) return cppan::unexpected(hit_result.error());
  const double input = field_number(&totals, "input");
  const double output = field_number(&totals, "output");
  const double reasoning = field_number(&totals, "reasoning");
  const double cache_read = field_number(&totals, "cacheRead");
  const double cache_write = field_number(&totals, "cacheWrite");
  const double web_search = field_number(&totals, "webSearch");
  const double web_fetch = field_number(&totals, "webFetch");
  const double image_search = field_number(&totals, "imageSearch");
  std::vector<std::string> lines;
  lines.push_back("Tokens   input " + format_tokens(input) + " · output " + format_tokens(output) +
                  " (reasoning " + format_tokens(reasoning) + ")");
  std::string cache = "Cache    read " + format_tokens(cache_read) + " · write " + format_tokens(cache_write);
  if (hit_result->is_number()) cache += " · hit " + number_text(hit_result->as_number()) + "%";
  else if (hit_result->is_object() && hit_result->find("$opaque") != nullptr) {
    const std::string marker = hit_result->find("$opaque")->as_string();
    if (marker != "undefined") cache += " · hit " + marker + "%";
  }
  lines.push_back(std::move(cache));
  lines.push_back("Server   web search " + number_text(web_search) + " · fetch " + number_text(web_fetch) +
                  " · image search " + number_text(image_search));
  return lines;
}
}  // namespace tokens
