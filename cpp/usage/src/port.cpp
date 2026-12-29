// Port of src.shared.providers.usage (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cmath>
#include <cstdint>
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
[[nodiscard]] Json undefined_marker() {
  Json::Object object;
  object.emplace_back("$opaque", Json::string("undefined"));
  return Json::object(std::move(object));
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
[[nodiscard]] std::optional<double> safe_count(const Json* value) {
  if (value == nullptr || !value->is_number()) return std::nullopt;
  const double number = value->as_number();
  if (!std::isfinite(number) || std::trunc(number) != number || std::fabs(number) > 9007199254740991.0 ||
      number < 0.0) {
    return std::nullopt;
  }
  return number == 0.0 ? 0.0 : number;
}
[[nodiscard]] const Json* property(const Json& value, std::string_view key, bool& invalid) {
  if (value.is_null()) { invalid = true; return nullptr; }
  if (!value.is_object()) return nullptr;
  return value.find(key);
}
[[nodiscard]] bool truthy(const Json* value) {
  if (value == nullptr) return false;
  switch (value->kind()) {
    case Json::Kind::Null: return false;
    case Json::Kind::Bool: return value->as_bool();
    case Json::Kind::Int: return value->as_int() != 0;
    case Json::Kind::Real: {
      const double number = value->as_real();
      return number != 0.0 && !std::isnan(number);
    }
    case Json::Kind::String: return !value->as_string().empty();
    case Json::Kind::Array:
    case Json::Kind::Object: return true;
  }
  return false;
}
}  // namespace
[[nodiscard]] ServerToolUseFast parseServerToolUseFast(const cppan::Json& server, const cppan::Json& options) {
  if (server.is_object() && server.as_object().empty() &&
      (options.is_object() && options.as_object().empty())) {
    return ServerToolUseFast{0.0, 0.0, 0.0};
  }
  bool invalid = false;
  const Json* tool_search = property(server, "tool_search", invalid);
  if (invalid) throw cppan::PortError{"TypeError", "server is null"};
  const Json* tool_fetch = property(server, "tool_fetch", invalid);
  const Json* tool_image = property(server, "tool_image_search", invalid);
  bool options_nulls = false;
  const auto resolve = [&](const Json* direct, const char* alias_key) -> std::optional<double> {
    if (const auto count = safe_count(direct); count.has_value()) return count;
    if (alias_key != nullptr) {
      const Json* include = property(options, "includeWebAliases", options_nulls);
      if (options_nulls) {
        invalid = true;
        return std::nullopt;
      }
      if (truthy(include)) {
        bool alias_invalid = false;
        const Json* alias = property(server, alias_key, alias_invalid);
        if (const auto count = safe_count(alias); count.has_value()) return count;
      }
    }
    return 0.0;
  };
  const auto search = resolve(tool_search, "web_search_requests");
  if (invalid) throw cppan::PortError{"TypeError", "options is null"};
  const auto fetch = resolve(tool_fetch, "web_fetch_requests");
  if (invalid) throw cppan::PortError{"TypeError", "options is null"};
  const auto image = safe_count(tool_image);
  return ServerToolUseFast{search.value_or(0.0), fetch.value_or(0.0), image.value_or(0.0)};
}
[[nodiscard]] UsageCountFast usageCountFast(const cppan::Json& value) {
  const auto count = safe_count(&value);
  if (!count.has_value()) return UsageCountFast{false, 0.0};
  return UsageCountFast{true, *count};
}
[[nodiscard]] UsageSectionFast usageSectionFast(const cppan::Json& value) {
  if (!value.is_object()) return UsageSectionFast{nullptr};
  return UsageSectionFast{&value};
}
[[nodiscard]] cppan::Result<cppan::Json> usageCount(const cppan::Json& value) {
  const UsageCountFast result = usageCountFast(value);
  if (!result.defined) return undefined_marker();
  return Json::real(result.value);
}
[[nodiscard]] cppan::Result<cppan::Json> usageSection(const cppan::Json& value) {
  const UsageSectionFast result = usageSectionFast(value);
  if (result.section == nullptr) return undefined_marker();
  return js_numbers(*result.section);
}
[[nodiscard]] cppan::Result<cppan::Json> parseServerToolUse(const cppan::Json& server,
                                                            const cppan::Json& options) {
  try {
    const ServerToolUseFast result = parseServerToolUseFast(server, options);
    return Json::object({{"tool_search", Json::real(result.tool_search)},
                         {"tool_fetch", Json::real(result.tool_fetch)},
                         {"tool_image_search", Json::real(result.tool_image_search)}});
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
}  // namespace usage
