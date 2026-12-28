// Port of src.shared.providers.responses-usage (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cmath>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module responses_usage;
namespace responses_usage {
namespace {
using cppan::Json;
[[nodiscard]] std::optional<double> usage_count(const Json* value) {
  if (value == nullptr || !value->is_number()) return std::nullopt;
  const double number = value->as_number();
  if (!std::isfinite(number) || std::trunc(number) != number || std::fabs(number) > 9007199254740991.0 ||
      number < 0.0) {
    return std::nullopt;
  }
  return number == 0.0 ? 0.0 : number;
}
[[nodiscard]] const Json* field(const Json* object, std::string_view key) {
  if (object == nullptr || !object->is_object()) return nullptr;
  return object->find(key);
}
[[nodiscard]] const Json* section(const Json* value) {
  return value != nullptr && value->is_object() ? value : nullptr;
}
[[nodiscard]] const Json* property(const Json& object, std::string_view key) {
  return object.is_object() ? object.find(key) : nullptr;
}
[[nodiscard]] Json parse_server_tool_use(const Json* server) {
  Json::Object result;
  result.emplace_back("tool_search", Json::real(usage_count(field(server, "tool_search")).value_or(0.0)));
  result.emplace_back("tool_fetch", Json::real(usage_count(field(server, "tool_fetch")).value_or(0.0)));
  result.emplace_back("tool_image_search",
                      Json::real(usage_count(field(server, "tool_image_search")).value_or(0.0)));
  return Json::object(std::move(result));
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> parseResponsesUsage(const cppan::Json& raw) {
  if (raw.is_null()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'input_tokens')"});
  }
  const auto input = usage_count(property(raw, "input_tokens"));
  const auto output = usage_count(property(raw, "output_tokens"));
  const auto total = usage_count(property(raw, "total_tokens"));
  const Json* input_details = section(property(raw, "input_tokens_details"));
  const Json* output_details = section(property(raw, "output_tokens_details"));
  const auto cached = usage_count(field(input_details, "cached_tokens"));
  const auto reasoning = usage_count(field(output_details, "reasoning_tokens"));
  const Json* server = section(property(raw, "server_tool_use"));
  double input_tokens = input.value_or(0.0);
  double output_tokens = output.value_or(0.0);
  Json::Object usage;
  usage.emplace_back("inputTokens", Json::real(input_tokens));
  usage.emplace_back("outputTokens", Json::real(output_tokens));
  if (cached.has_value() && *cached <= input_tokens) {
    input_tokens -= *cached;
    usage[0].second = Json::real(input_tokens);
    usage.emplace_back("cacheReadTokens", Json::real(*cached));
  }
  if (reasoning.has_value() && *reasoning <= output_tokens) {
    usage.emplace_back("reasoningTokens", Json::real(*reasoning));
  }
  if (input.has_value() && output.has_value()) {
    const double sum = *input + *output;
    if (std::isfinite(sum) && std::trunc(sum) == sum && std::fabs(sum) <= 9007199254740991.0 &&
        (!total.has_value() || *total == sum)) {
      usage.emplace_back("totalTokens", Json::real(sum));
    }
  } else if (total.has_value() && *total >= input_tokens + output_tokens) {
    usage.emplace_back("totalTokens", Json::real(*total));
  }
  if (server != nullptr) usage.emplace_back("serverToolUse", parse_server_tool_use(server));
  return Json::object(std::move(usage));
}
}  // namespace responses_usage
