// Port of src.shared.runtime.cost (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdint>
#include <cstdlib>
#include <fstream>
#include <iterator>
#include <limits>
#include <map>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module cost;
namespace cost {
namespace {
using cppan::Json;
[[nodiscard]] std::string number_text(double value) {
  if (!std::isfinite(value)) return std::isnan(value) ? "NaN" : value > 0 ? "Infinity" : "-Infinity";
  if (value == 0.0) return "0";
  if (std::trunc(value) == value && std::fabs(value) < 1e15) {
    return std::to_string(static_cast<std::int64_t>(value));
  }
  return std::to_string(value);
}
[[nodiscard]] double js_round(double value) {
  if (!std::isfinite(value)) return value;
  return std::floor(value + 0.5);
}
void format_fixed(double value, int digits, std::string& out) {
  char buffer[128];
  if (std::isnan(value)) { out = "NaN"; return; }
  if (std::isinf(value)) { out = value > 0 ? "Infinity" : "-Infinity"; return; }
  std::snprintf(buffer, sizeof buffer, "%.*f", digits, value);
  out = buffer;
}
[[nodiscard]] std::string usd_text(double value) {
  std::string text;
  format_fixed(value, value >= 1.0 ? 2 : 4, text);
  return "$" + text;
}
[[nodiscard]] std::string grouped_tokens(double value) {
  const double rounded = js_round(value);
  if (std::isnan(rounded)) return "NaN";
  if (std::isinf(rounded)) return rounded > 0 ? "∞" : "-∞";
  const bool negative = rounded < 0;
  const std::string digits = std::to_string(static_cast<std::int64_t>(std::fabs(rounded)));
  std::string grouped;
  const std::size_t length = digits.size();
  for (std::size_t index = 0; index < length; ++index) {
    if (index > 0 && (length - index) % 3 == 0) grouped.push_back(',');
    grouped.push_back(digits[index]);
  }
  return negative ? "-" + grouped : grouped;
}
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
[[nodiscard]] double js_number(const Json* value, std::string_view name) {
  if (value == nullptr || !value->is_object()) return std::numeric_limits<double>::quiet_NaN();
  const Json* field = value->find(name);
  if (field == nullptr) return std::numeric_limits<double>::quiet_NaN();
  if (field->is_number()) return field->as_number();
  if (field->is_null()) return 0.0;
  if (field->is_bool()) return field->as_bool() ? 1.0 : 0.0;
  return std::numeric_limits<double>::quiet_NaN();
}
[[nodiscard]] double opt_price(const Json& price, std::string_view name) {
  const Json* field = price.find(name);
  if (field == nullptr || field->is_null()) return 0.0;
  return field->is_number() ? field->as_number() : std::numeric_limits<double>::quiet_NaN();
}
[[nodiscard]] cppan::Result<double> estimate_cost(const Json& totals, const Json& price) {
  if (!totals.is_object()) {
    return cppan::unexpected(type_error(totals.is_null() ? "Cannot read properties of null (reading 'input')"
                                                         : "Cannot read properties of undefined (reading 'input')"));
  }
  if (!price.is_object()) {
    return cppan::unexpected(type_error(price.is_null() ? "Cannot read properties of null (reading 'input')"
                                                        : "Cannot read properties of undefined (reading 'input')"));
  }
  const double result =
      (js_number(&totals, "input") * js_number(&price, "input") +
       js_number(&totals, "output") * js_number(&price, "output") +
       js_number(&totals, "cacheRead") * opt_price(price, "cacheRead") +
       js_number(&totals, "cacheWrite") * opt_price(price, "cacheWrite")) / 1000000.0;
  return result;
}
[[nodiscard]] double parse_turn_number(const std::string& key) {
  const std::size_t colon = key.find(':');
  const std::string head = colon == std::string::npos ? key : key.substr(0, colon);
  std::size_t begin = 0, end = head.size();
  while (begin < end && (head[begin] == ' ' || head[begin] == '\t' || head[begin] == '\n' || head[begin] == '\r')) ++begin;
  while (end > begin && (head[end - 1] == ' ' || head[end - 1] == '\t' || head[end - 1] == '\n' || head[end - 1] == '\r')) --end;
  if (begin == end) return 0.0;
  const std::string trimmed = head.substr(begin, end - begin);
  char* parsed_end = nullptr;
  const double value = std::strtod(trimmed.c_str(), &parsed_end);
  if (parsed_end == trimmed.c_str() || *parsed_end != '\0') return std::numeric_limits<double>::quiet_NaN();
  return value;
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> readPricing(std::string_view file) {
  std::ifstream input{std::string(file), std::ios::binary};
  if (!input) return Json::object();
  const std::string content((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
  Json parsed;
  try {
    parsed = cppan::parse(content);
  } catch (...) {
    return Json::object();
  }
  if (!parsed.is_object()) return Json::object();
  Json::Object table;
  for (const auto& [key, value] : parsed.as_object()) {
    if (!value.is_object()) continue;
    const Json* in = value.find("input");
    const Json* out = value.find("output");
    if (in == nullptr || out == nullptr || !in->is_number() || !out->is_number()) continue;
    Json::Object entry;
    entry.emplace_back("input", Json::real(in->as_number()));
    entry.emplace_back("output", Json::real(out->as_number()));
    const Json* read = value.find("cacheRead");
    if (read != nullptr && read->is_number()) entry.emplace_back("cacheRead", Json::real(read->as_number()));
    const Json* write = value.find("cacheWrite");
    if (write != nullptr && write->is_number()) entry.emplace_back("cacheWrite", Json::real(write->as_number()));
    table.emplace_back(key, Json::object(std::move(entry)));
  }
  return Json::object(std::move(table));
}
[[nodiscard]] cppan::Result<double> estimateCost(const cppan::Json& totals, const cppan::Json& price) {
  return estimate_cost(totals, price);
}
[[nodiscard]] cppan::Result<std::string> formatUsd(double value) { return usd_text(value); }
[[nodiscard]] cppan::Result<std::string> formatTokens(double value) { return grouped_tokens(value); }
[[nodiscard]] cppan::Result<std::vector<std::string>> costReport(const cppan::Json& totals, const cppan::Json& price,
                                                             std::string_view route, std::string_view pricing_file) {
  if (!totals.is_object()) {
    return cppan::unexpected(type_error(totals.is_null() ? "Cannot read properties of null (reading 'input')"
                                                         : "Cannot read properties of undefined (reading 'input')"));
  }
  if (!price.is_object()) {
    return cppan::unexpected(type_error(price.is_null() ? "Cannot read properties of null (reading 'input')"
                                                        : "Cannot read properties of undefined (reading 'input')"));
  }
  auto pricing_field = [&](std::string_view name) -> cppan::Result<double> {
    const Json* field = price.find(name);
    if (field == nullptr) return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'toFixed')"));
    if (field->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'toFixed')"));
    if (!field->is_number()) return cppan::unexpected(type_error("(intermediate value).toFixed is not a function"));
    return field->as_number();
  };
  const cppan::Result<double> estimate = estimate_cost(totals, price);
  if (!estimate.has_value()) return cppan::unexpected(estimate.error());
  const std::string headline = usd_text(*estimate) + " estimated · " + std::string(route);
  const Json* totals_in = totals.find("input");
  const Json* totals_out = totals.find("output");
  const double in_tokens = totals_in != nullptr && totals_in->is_number() ? totals_in->as_number()
                              : (totals_in != nullptr && totals_in->is_null() ? 0.0
                                 : std::numeric_limits<double>::quiet_NaN());
  const double out_tokens = totals_out != nullptr && totals_out->is_number() ? totals_out->as_number()
                                : (totals_out != nullptr && totals_out->is_null() ? 0.0
                                   : std::numeric_limits<double>::quiet_NaN());
  const cppan::Result<double> price_in = pricing_field("input");
  if (!price_in.has_value()) return cppan::unexpected(price_in.error());
  const cppan::Result<double> price_out = pricing_field("output");
  if (!price_out.has_value()) return cppan::unexpected(price_out.error());
  std::vector<std::string> lines;
  lines.push_back(headline);
  lines.push_back("input " + grouped_tokens(in_tokens) + " × " + usd_text(*price_in) + "/M");
  lines.push_back("output " + grouped_tokens(out_tokens) + " × " + usd_text(*price_out) + "/M");
  if (price.find("cacheRead") != nullptr) {
    const Json* read = price.find("cacheRead");
    if (!read->is_number()) {
      return cppan::unexpected(type_error(read->is_null() ? "Cannot read properties of null (reading 'toFixed')"
                                                          : "undefined.toFixed is not a function"));
    }
    const Json* tokens = totals.find("cacheRead");
    const double count = tokens != nullptr && tokens->is_number() ? tokens->as_number()
                           : (tokens != nullptr && tokens->is_null() ? 0.0
                              : std::numeric_limits<double>::quiet_NaN());
    lines.push_back("cache read " + grouped_tokens(count) + " × " + usd_text(read->as_number()) + "/M");
  }
  if (price.find("cacheWrite") != nullptr) {
    const Json* write = price.find("cacheWrite");
    if (!write->is_number()) {
      return cppan::unexpected(type_error(write->is_null() ? "Cannot read properties of null (reading 'toFixed')"
                                                           : "undefined.toFixed is not a function"));
    }
    const Json* tokens = totals.find("cacheWrite");
    const double count = tokens != nullptr && tokens->is_number() ? tokens->as_number()
                           : (tokens != nullptr && tokens->is_null() ? 0.0
                              : std::numeric_limits<double>::quiet_NaN());
    lines.push_back("cache write " + grouped_tokens(count) + " × " + usd_text(write->as_number()) + "/M");
  }
  lines.push_back("prices from " + std::string(pricing_file));
  return lines;
}
[[nodiscard]] cppan::Result<std::vector<std::string>> costBreakdown(const cppan::Json& by_step,
                                                                 const cppan::Json& price) {
  if (!by_step.is_array()) return cppan::unexpected(type_error("byStep is not iterable"));
  struct Totals { double input = 0, output = 0, cache_read = 0, cache_write = 0; };
  std::map<double, Totals> turns;
  for (const Json& entry : by_step.as_array()) {
    if (!entry.is_array() || entry.as_array().size() < 2 || !entry.as_array()[0].is_string()) {
      return cppan::unexpected(type_error("byStep is not iterable"));
    }
    const std::string key = entry.as_array()[0].as_string();
    const Json& usage = entry.as_array()[1];
    const double turn = parse_turn_number(key);
    if (!std::isfinite(turn) || std::trunc(turn) != turn || std::fabs(turn) > 9007199254740991.0) continue;
    Totals& totals = turns[turn];
    totals.input += js_number(&usage, "inputTokens");
    totals.output += js_number(&usage, "outputTokens");
    const Json* read = usage.is_object() ? usage.find("cacheReadTokens") : nullptr;
    if (read != nullptr && !read->is_null()) totals.cache_read += js_number(&usage, "cacheReadTokens");
    const Json* write = usage.is_object() ? usage.find("cacheWriteTokens") : nullptr;
    if (write != nullptr && !write->is_null()) totals.cache_write += js_number(&usage, "cacheWriteTokens");
  }
  std::vector<std::string> lines;
  for (const auto& [turn, totals] : turns) {
    Json totals_json = Json::object({
        {"input", Json::real(totals.input)},
        {"output", Json::real(totals.output)},
        {"cacheRead", Json::real(totals.cache_read)},
        {"cacheWrite", Json::real(totals.cache_write)},
    });
    const cppan::Result<double> estimate = estimate_cost(totals_json, price);
    if (!estimate.has_value()) return cppan::unexpected(estimate.error());
    lines.push_back("turn " + number_text(turn) + ": " + usd_text(*estimate) + " · in " +
                    grouped_tokens(totals.input) + " out " + grouped_tokens(totals.output));
  }
  return lines;
}
}  // namespace cost
