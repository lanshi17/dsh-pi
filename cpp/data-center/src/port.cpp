// Port of src.storage.data.data-center (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module data_center;
namespace data_center {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] cppan::PortError plain_error(std::string m) { return cppan::PortError{"Error", std::move(m)}; }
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
[[nodiscard]] bool js_truthy(const Json& value) {
  if (value.is_null()) return false;
  if (value.is_bool()) return value.as_bool();
  if (value.is_number()) return value.as_number() != 0.0 && !std::isnan(value.as_number());
  if (value.is_string()) return !value.as_string().empty();
  return true;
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
[[nodiscard]] std::string js_number(double value) {
  if (std::isnan(value)) return "NaN";
  if (std::isinf(value)) return value < 0 ? "-Infinity" : "Infinity";
  if (value == 0.0) return "0";
  char buffer[64];
  const auto result = std::to_chars(buffer, buffer + sizeof(buffer), value);
  if (result.ec == std::errc()) return std::string(buffer, result.ptr);
  return "NaN";
}
[[nodiscard]] std::string to_fixed1(double value) {
  if (std::isnan(value)) return "NaN";
  if (std::isinf(value)) return value < 0 ? "-Infinity" : "Infinity";
  const long double scaled = static_cast<long double>(value) * 10.0L;
  const long double rounded = std::floor(scaled + 0.5L);
  const long double absolute = std::fabs(rounded);
  const long long units = static_cast<long long>(absolute);
  std::string out;
  if (value < 0.0) out.push_back('-');
  out += std::to_string(units / 10);
  out.push_back('.');
  out.push_back(static_cast<char>('0' + (units % 10)));
  return out;
}
void set_prop(Json::Object& object, const std::string& key, Json value) {
  for (auto& entry : object) {
    if (entry.first == key) { entry.second = std::move(value); return; }
  }
  object.emplace_back(key, std::move(value));
}
void spread_into(Json::Object& object, const Json& source) {
  if (source.is_object()) {
    for (const auto& [name, item] : source.as_object()) set_prop(object, name, item);
    return;
  }
  if (source.is_array()) {
    for (std::size_t i = 0; i < source.as_array().size(); ++i) {
      set_prop(object, std::to_string(i), source.as_array()[i]);
    }
    return;
  }
  if (source.is_string()) {
    const std::string& text = source.as_string();
    std::size_t index = 0;
    std::size_t key = 0;
    while (index < text.size()) {
      const std::size_t begin = index;
      const auto cp = next_cp(text, index);
      if (!cp.has_value()) break;
      (void)cp;
      set_prop(object, std::to_string(key), Json::string(text.substr(begin, index - begin)));
      ++key;
    }
  }
}
[[nodiscard]] const Json* field(const Json& value, const char* key) {
  return value.is_object() ? value.find(key) : nullptr;
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> formatBytes(double size) {
  if (size < 1024.0) return js_number(size) + " B";
  if (size < 1048576.0) return to_fixed1(size / 1024.0) + " KiB";
  return to_fixed1(size / 1048576.0) + " MiB";
}
[[nodiscard]] cppan::Result<cppan::Json> updateModels(const cppan::Json& profile, std::string_view id, const cppan::Json& patch) {
  if (profile.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'models')"));
  std::vector<const Json*> models;
  const Json* models_field = field(profile, "models");
  if (models_field != nullptr && models_field->is_array()) {
    for (const Json& item : models_field->as_array()) models.push_back(&item);
  }
  const std::string id_text(id);
  int index = -1;
  for (std::size_t i = 0; i < models.size(); ++i) {
    const Json& entry = *models[i];
    if (entry.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'id')"));
    const Json* entry_id = field(entry, "id");
    if (entry_id != nullptr && entry_id->is_string() && entry_id->as_string() == id_text) {
      index = static_cast<int>(i);
      break;
    }
  }
  if (!js_truthy(patch)) {
    if (index < 0) return cppan::unexpected(plain_error("Model no longer exists."));
    if (models.size() == 1) return cppan::unexpected(plain_error("Remove the provider to delete its last model."));
    Json::Array out;
    for (const Json& entry : models_field->as_array()) {
      if (entry.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'id')"));
      const Json* entry_id = field(entry, "id");
      if (entry_id != nullptr && entry_id->is_string() && entry_id->as_string() == id_text) continue;
      out.push_back(js_numbers(entry));
    }
    return Json::array(std::move(out));
  }
  Json::Array out;
  if (index < 0) {
    for (const Json& entry : models_field->as_array()) out.push_back(js_numbers(entry));
    Json::Object added;
    spread_into(added, patch);
    set_prop(added, "id", Json::string(id_text));
    out.push_back(Json::object(std::move(added)));
  } else {
    for (std::size_t i = 0; i < models.size(); ++i) {
      const Json& entry = *models[i];
      if (static_cast<int>(i) != index) {
        out.push_back(js_numbers(entry));
        continue;
      }
      Json::Object updated;
      spread_into(updated, entry);
      spread_into(updated, patch);
      set_prop(updated, "id", Json::string(id_text));
      out.push_back(Json::object(std::move(updated)));
    }
  }
  Json result = Json::array(std::move(out));
  return js_numbers(std::move(result));
}
[[nodiscard]] std::string_view formatBytesFast(double size) {
  if (size == 0.0) return "0 B";
  static thread_local std::string storage;
  const cppan::Result<std::string> built = formatBytes(size);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] ModelListFast updateModelsFast(const cppan::Json& profile, std::string_view id,
                                            const cppan::Json& patch) {
  if (!js_truthy(patch) && !profile.is_null()) {
    const Json* models_field = field(profile, "models");
    if (models_field != nullptr && models_field->is_array()) {
      double index = -1.0;
      std::size_t position = 0;
      for (const Json& entry : models_field->as_array()) {
        if (entry.is_null()) throw type_error("Cannot read properties of null (reading 'id')");
        const Json* entry_id = field(entry, "id");
        if (entry_id != nullptr && entry_id->is_string() && entry_id->as_string() == id) {
          index = static_cast<double>(position);
          break;
        }
        ++position;
      }
      if (index >= 0.0) {
        if (models_field->as_array().size() == 1) throw plain_error("Remove the provider to delete its last model.");
        return ModelListFast{models_field, index};
      }
    }
  }
  static thread_local Json storage;
  const cppan::Result<cppan::Json> built = updateModels(profile, id, patch);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return ModelListFast{&storage, -1.0};
}
}  // namespace data_center
