// Port of src.terminal.chat.session.session-secrets (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <charconv>
#include <cmath>
#include <cstddef>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module session_secrets;
namespace session_secrets {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] std::string js_number(double value) {
  if (std::isnan(value)) return "NaN";
  if (std::isinf(value)) return value < 0 ? "-Infinity" : "Infinity";
  if (value == 0.0) return "0";
  char buffer[64];
  const auto result = std::to_chars(buffer, buffer + sizeof(buffer), value);
  if (result.ec == std::errc()) return std::string(buffer, result.ptr);
  return "NaN";
}
[[nodiscard]] std::string js_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_string()) return value->as_string();
  if (value->is_number()) return js_number(value->as_number());
  if (value->is_array()) {
    std::string out;
    for (std::size_t i = 0; i < value->as_array().size(); ++i) {
      if (i != 0) out.push_back(',');
      const Json& item = value->as_array()[i];
      if (item.is_null()) continue;
      out += js_string(&item);
    }
    return out;
  }
  return "[object Object]";
}
[[nodiscard]] std::string join_element(const Json& value) {
  if (value.is_null()) return "";
  return js_string(&value);
}
[[nodiscard]] const Json* field(const Json& entry, const char* key) {
  return entry.is_object() ? entry.find(key) : nullptr;
}
[[nodiscard]] std::string kind_label(const Json* kind, bool zh) {
  if (kind == nullptr || !kind->is_string()) return "";
  const std::string& value = kind->as_string();
  if (value == "key") return zh ? "密钥" : "key";
  if (value == "token") return zh ? "令牌" : "token";
  if (value == "private key") return zh ? "私钥" : "private key";
  if (value == "credential") return zh ? "密码或凭据" : "password / credential";
  return "";
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> sessionSecretChoiceLabel(const cppan::Json& entry, bool zh) {
  try {
    if (entry.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'name')"));
    const Json* name = field(entry, "name");
    const Json* ref = field(entry, "ref");
    std::vector<std::string> parts;
    if (name == nullptr || name->is_null()) {
      parts.push_back("[secret " + js_string(ref) + "]");
    } else {
      parts.push_back(join_element(*name));
    }
    if (name != nullptr) {
      parts.push_back("[secret " + js_string(ref) + "]");
    }
    parts.push_back(kind_label(field(entry, "kind"), zh));
    std::string out;
    for (std::size_t i = 0; i < parts.size(); ++i) {
      if (i != 0) out += " · ";
      out += parts[i];
    }
    return out;
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
[[nodiscard]] std::string_view sessionSecretChoiceLabelFast(const cppan::Json& entry, bool zh) {
  if (entry.is_null()) throw type_error("Cannot read properties of null (reading 'name')");
  static thread_local std::string storage;
  const cppan::Json* name = entry.is_object() ? entry.find("name") : nullptr;
  const cppan::Json* ref = entry.is_object() ? entry.find("ref") : nullptr;
  const cppan::Json* kind = entry.is_object() ? entry.find("kind") : nullptr;
  if ((name == nullptr || name->is_null()) && ref != nullptr && ref->is_string() &&
      kind != nullptr && kind->is_string()) {
    const std::string& kind_value = kind->as_string();
    const char* label = nullptr;
    if (kind_value == "key") label = zh ? "密钥" : "key";
    else if (kind_value == "token") label = zh ? "令牌" : "token";
    else if (kind_value == "private key") label = zh ? "私钥" : "private key";
    else if (kind_value == "credential") label = zh ? "密码或凭据" : "password / credential";
    if (label != nullptr) {
      storage.clear();
      storage.reserve(ref->as_string().size() + 16);
      storage.append("[secret ").append(ref->as_string()).append("] · ").append(label);
      return storage;
    }
  }
  const cppan::Result<std::string> built = sessionSecretChoiceLabel(entry, zh);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
}  // namespace session_secrets
