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
}  // namespace
[[nodiscard]] ResponsesUsageFast parseResponsesUsageFast(const cppan::Json& raw) {
  if (raw.is_null()) throw cppan::PortError{"TypeError", "Cannot read properties of null (reading 'input_tokens')"};
  const auto input = usage_count(property(raw, "input_tokens"));
  const auto output = usage_count(property(raw, "output_tokens"));
  const auto total = usage_count(property(raw, "total_tokens"));
  const cppan::Json* input_details = section(property(raw, "input_tokens_details"));
  const cppan::Json* output_details = section(property(raw, "output_tokens_details"));
  const auto cached = usage_count(field(input_details, "cached_tokens"));
  const auto reasoning = usage_count(field(output_details, "reasoning_tokens"));
  const cppan::Json* server = section(property(raw, "server_tool_use"));
  double input_tokens = input.value_or(0.0);
  double output_tokens = output.value_or(0.0);
  bool has_cache_read = false;
  double cache_read_tokens = 0.0;
  if (cached.has_value() && *cached <= input_tokens) {
    input_tokens -= *cached;
    has_cache_read = true;
    cache_read_tokens = *cached;
  }
  const bool has_reasoning = reasoning.has_value() && *reasoning <= output_tokens;
  bool has_total = false;
  double total_tokens = 0.0;
  if (input.has_value() && output.has_value()) {
    const double sum = *input + *output;
    if (std::isfinite(sum) && std::trunc(sum) == sum && std::fabs(sum) <= 9007199254740991.0 &&
        (!total.has_value() || *total == sum)) {
      has_total = true;
      total_tokens = sum;
    }
  } else if (total.has_value() && *total >= input_tokens + output_tokens) {
    has_total = true;
    total_tokens = *total;
  }
  const bool has_server_tool_use = server != nullptr;
  double tool_search = 0.0, tool_fetch = 0.0, tool_image_search = 0.0;
  if (server != nullptr) {
    tool_search = usage_count(field(server, "tool_search")).value_or(0.0);
    tool_fetch = usage_count(field(server, "tool_fetch")).value_or(0.0);
    tool_image_search = usage_count(field(server, "tool_image_search")).value_or(0.0);
  }
  return ResponsesUsageFast{input_tokens, output_tokens, has_cache_read, cache_read_tokens,
                            has_reasoning, reasoning.value_or(0.0), has_total, total_tokens,
                            has_server_tool_use, tool_search, tool_fetch, tool_image_search};
}
[[nodiscard]] cppan::Result<cppan::Json> parseResponsesUsage(const cppan::Json& raw) {
  try {
    const ResponsesUsageFast result = parseResponsesUsageFast(raw);
    cppan::Json::Object usage;
    usage.emplace_back("inputTokens", cppan::Json::real(result.input_tokens));
    usage.emplace_back("outputTokens", cppan::Json::real(result.output_tokens));
    if (result.has_cache_read) usage.emplace_back("cacheReadTokens", cppan::Json::real(result.cache_read_tokens));
    if (result.has_reasoning) usage.emplace_back("reasoningTokens", cppan::Json::real(result.reasoning_tokens));
    if (result.has_total) usage.emplace_back("totalTokens", cppan::Json::real(result.total_tokens));
    if (result.has_server_tool_use) {
      usage.emplace_back("serverToolUse", cppan::Json::object(
          {{"tool_search", cppan::Json::real(result.tool_search)},
           {"tool_fetch", cppan::Json::real(result.tool_fetch)},
           {"tool_image_search", cppan::Json::real(result.tool_image_search)}}));
    }
    return cppan::Json::object(std::move(usage));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
}  // namespace responses_usage
