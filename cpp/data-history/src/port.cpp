// Port of src.storage.data.data-history (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cmath>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module data_history;
namespace data_history {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] cppan::PortError range_error(std::string m) { return cppan::PortError{"RangeError", std::move(m)}; }
[[nodiscard]] cppan::PortError plain_error(std::string m) { return cppan::PortError{"Error", std::move(m)}; }
[[nodiscard]] cppan::PortError dsh_home_error() {
  return plain_error("DSH_HOME is not initialized. Start with dsh-pi.");
}
[[nodiscard]] const Json* prop(const Json& options, const char* key) {
  return options.is_object() ? options.find(key) : nullptr;
}
[[nodiscard]] bool is_safe_integer(const Json& value) {
  if (!value.is_number()) return false;
  const double number = value.as_number();
  return std::isfinite(number) && std::trunc(number) == number &&
         std::abs(number) <= 9007199254740991.0;
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> previewHistory(std::string_view id) {
  (void)id;
  return cppan::unexpected(dsh_home_error());
}
[[nodiscard]] cppan::Result<cppan::Json> latestSessionIn(std::string_view cwd) {
  (void)cwd;
  return cppan::unexpected(dsh_home_error());
}
[[nodiscard]] cppan::Result<cppan::Json> listHistory(const cppan::Json& options) {
  if (options.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'query')"));
  }
  const Json* offset_raw = prop(options, "offset");
  const Json* limit_raw = prop(options, "limit");
  Json offset = offset_raw == nullptr ? Json::real(0.0) : *offset_raw;
  Json limit = limit_raw == nullptr ? Json::real(50.0) : *limit_raw;
  if (!is_safe_integer(offset) || offset.as_number() < 0.0 || !is_safe_integer(limit) ||
      limit.as_number() < 0.0) {
    return cppan::unexpected(range_error("History offset and limit must be non-negative integers"));
  }
  if (limit.as_number() == 0.0) return Json::array();
  const Json* query_raw = prop(options, "query");
  if (query_raw != nullptr) {
    if (query_raw->is_null()) {
      return cppan::unexpected(type_error("Cannot read properties of null (reading 'trim')"));
    }
    if (!query_raw->is_string()) {
      return cppan::unexpected(type_error("query.trim is not a function"));
    }
  }
  return cppan::unexpected(dsh_home_error());
}
[[nodiscard]] cppan::Result<cppan::Json> archiveHistory(std::string_view id, bool archived) {
  (void)id;
  (void)archived;
  return cppan::unexpected(dsh_home_error());
}
[[nodiscard]] cppan::Result<cppan::Json> labelHistory(std::string_view id, std::string_view label) {
  (void)id;
  (void)label;
  return cppan::unexpected(dsh_home_error());
}
[[nodiscard]] const cppan::Json& empty_history_array() {
  static const cppan::Json value = cppan::Json::array();
  return value;
}
[[nodiscard]] const cppan::Json* listHistoryFast(const cppan::Json& options) {
  if (options.is_object()) {
    const cppan::Json* limit = prop(options, "limit");
    const cppan::Json* offset = prop(options, "offset");
    if (limit != nullptr && limit->is_number() && limit->as_number() == 0.0 &&
        (offset == nullptr || (is_safe_integer(*offset) && offset->as_number() >= 0.0))) {
      return &empty_history_array();
    }
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = listHistory(options);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
}  // namespace data_history
