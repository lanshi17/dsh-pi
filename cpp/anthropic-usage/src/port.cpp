// Port of src.providers.anthropic.usage (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cmath>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module usage;
namespace usage {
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
[[nodiscard]] double aliased_count(const Json* server, std::string_view direct, std::string_view alias) {
  if (const auto count = usage_count(field(server, direct)); count.has_value()) return *count;
  if (const auto count = usage_count(field(server, alias)); count.has_value()) return *count;
  return 0.0;
}
[[nodiscard]] Json parse_server_tool_use(const Json* server) {
  Json::Object result;
  result.emplace_back("tool_search", Json::real(aliased_count(server, "tool_search", "web_search_requests")));
  result.emplace_back("tool_fetch", Json::real(aliased_count(server, "tool_fetch", "web_fetch_requests")));
  result.emplace_back("tool_image_search",
                      Json::real(usage_count(field(server, "tool_image_search")).value_or(0.0)));
  return Json::object(std::move(result));
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> parseAnthropicUsage(const cppan::Json& raw) {
  if (raw.is_null()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'input_tokens')"});
  }
  const auto input = usage_count(property(raw, "input_tokens"));
  const auto output = usage_count(property(raw, "output_tokens"));
  const auto cached = usage_count(property(raw, "cache_read_input_tokens"));
  const auto created = usage_count(property(raw, "cache_creation_input_tokens"));
  const Json* output_details = section(property(raw, "output_tokens_details"));
  const auto thinking = usage_count(field(output_details, "thinking_tokens"));
  const Json* server = section(property(raw, "server_tool_use"));
  const double input_tokens = input.value_or(0.0);
  const double output_tokens = output.value_or(0.0);
  Json::Object usage;
  usage.emplace_back("inputTokens", Json::real(input_tokens));
  usage.emplace_back("outputTokens", Json::real(output_tokens));
  if (cached.has_value()) usage.emplace_back("cacheReadTokens", Json::real(*cached));
  if (created.has_value()) usage.emplace_back("cacheWriteTokens", Json::real(*created));
  if (thinking.has_value() && *thinking <= output_tokens) {
    usage.emplace_back("reasoningTokens", Json::real(*thinking));
  }
  if (input.has_value() && output.has_value()) {
    const double sum = *input + *output + cached.value_or(0.0) + created.value_or(0.0);
    if (std::isfinite(sum) && std::trunc(sum) == sum && std::fabs(sum) <= 9007199254740991.0) {
      usage.emplace_back("totalTokens", Json::real(sum));
    }
  }
  if (server != nullptr) usage.emplace_back("serverToolUse", parse_server_tool_use(server));
  return Json::object(std::move(usage));
}
[[nodiscard]] const cppan::Json* parseAnthropicUsageFast(const cppan::Json& raw) {
  if (raw.is_null()) {
    throw cppan::PortError{"TypeError", "Cannot read properties of null (reading 'input_tokens')"};
  }
  if (raw.is_object() && raw.as_object().empty()) {
    static const cppan::Json value = cppan::Json::object(
        {{"inputTokens", cppan::Json::real(0.0)}, {"outputTokens", cppan::Json::real(0.0)}});
    return &value;
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = parseAnthropicUsage(raw);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
}  // namespace usage
