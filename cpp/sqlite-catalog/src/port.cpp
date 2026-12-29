// Port of src.storage.sqlite.sqlite-catalog (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module sqlite_catalog;
namespace sqlite_catalog {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] bool is_ws_cp(std::uint32_t cp) {
  return cp == 0x09 || cp == 0x0A || cp == 0x0B || cp == 0x0C || cp == 0x0D || cp == 0x20 || cp == 0xA0 ||
         cp == 0x1680 || cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 ||
         cp == 0xFEFF || (cp >= 0x2000 && cp <= 0x200A);
}
[[nodiscard]] std::optional<char32_t> next_cp(std::string_view text, std::size_t& index) {
  if (index >= text.size()) return std::nullopt;
  const unsigned char first = static_cast<unsigned char>(text[index]);
  const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2
                          : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 0;
  if (length == 0 || index + length > text.size()) { ++index; return static_cast<char32_t>(first); }
  char32_t cp = length == 1 ? static_cast<char32_t>(first)
              : static_cast<char32_t>(first & (length == 2 ? 0x1F : length == 3 ? 0x0F : 0x07));
  for (std::size_t off = 0; off < length; ++off) {
    const unsigned char next = static_cast<unsigned char>(text[index + off]);
    if (off > 0 && (next & 0xC0) != 0x80) { ++index; return static_cast<char32_t>(first); }
    if (off > 0) cp = (cp << 6) | static_cast<char32_t>(next & 0x3F);
  }
  index += length;
  return cp;
}
[[nodiscard]] bool nonblank(std::string_view text) {
  std::size_t index = 0;
  while (index < text.size()) {
    const auto cp = next_cp(text, index);
    if (!cp.has_value() || !is_ws_cp(static_cast<std::uint32_t>(*cp))) return true;
  }
  return false;
}
}  // namespace
[[nodiscard]] const cppan::Json* catalogSelectionFast(const cppan::Json& entries) {
  if (entries.is_null()) throw type_error("Cannot read properties of null (reading 'find')");
  if (!entries.is_array()) throw type_error("entries.find is not a function");
  const Json* matched = nullptr;
  for (const Json& entry : entries.as_array()) {
    if (entry.is_null()) throw type_error("Cannot read properties of null (reading 'id')");
    const Json* id = entry.is_object() ? entry.find("id") : nullptr;
    if (id != nullptr && id->is_string() && id->as_string() == "agent-default-model") {
      matched = &entry;
      break;
    }
  }
  if (matched == nullptr) return nullptr;
  const Json* config = matched->find("config");
  if (config == nullptr || config->is_null() || !config->is_object()) return nullptr;
  const Json* provider = config->find("provider");
  const Json* model = config->find("model");
  if (provider == nullptr || model == nullptr || !provider->is_string() || !model->is_string()) return nullptr;
  if (!nonblank(provider->as_string()) || !nonblank(model->as_string())) return nullptr;
  static thread_local Json storage;
  storage = Json::object({{"provider", Json::string(provider->as_string())},
                          {"model", Json::string(model->as_string())}});
  return &storage;
}
[[nodiscard]] cppan::Result<cppan::Json> catalogSelection(const cppan::Json& entries) {
  try {
    const cppan::Json* result = catalogSelectionFast(entries);
    if (result == nullptr) return opaque_undefined();
    return *result;
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
}  // namespace sqlite_catalog
