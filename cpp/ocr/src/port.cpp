// Port of src.tools.ocr (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module ocr;
namespace ocr {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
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
[[nodiscard]] const Json* field(const Json& value, const char* key) {
  return value.is_object() ? value.find(key) : nullptr;
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> readOcrSettings(const cppan::Json& config) {
  if (config.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'ocrProvider')"));
  static constexpr const char* FIELDS[] = {
      "ocrProvider", "ocrMineruPreset", "ocrMineruEndpoint", "ocrMineruApiKeyEnv",
      "ocrPaddlePreset", "ocrPaddleEndpoint", "ocrPaddleApiKeyEnv",
      "responsesMedia", "responsesFilePurpose", "anthropicMedia", "anthropicFilePurpose"};
  Json::Object out;
  for (const char* key : FIELDS) {
    const Json* value = field(config, key);
    if (value == nullptr) out.emplace_back(key, opaque_undefined());
    else out.emplace_back(key, js_numbers(*value));
  }
  return Json::object(std::move(out));
}
[[nodiscard]] const cppan::Json* readOcrSettingsFast(const cppan::Json& config) {
  if (config.is_null()) throw type_error("Cannot read properties of null (reading 'ocrProvider')");
  if (!config.is_object()) {
    static const cppan::Json value = []() {
      const cppan::Result<cppan::Json> built = readOcrSettings(cppan::Json::object());
      return built.has_value() ? *built : cppan::Json::object();
    }();
    return &value;
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = readOcrSettings(config);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
}  // namespace ocr
