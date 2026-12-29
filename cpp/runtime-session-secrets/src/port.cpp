// Port of src.shared.runtime.session-secrets (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <map>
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
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
struct StoredSecret {
  std::string value;
  std::string kind;
  double created_at = 0.0;
  bool has_name = false;
  std::string name;
};
using VaultEntries = std::map<std::string, StoredSecret>;
std::map<std::string, VaultEntries> vaults;
[[nodiscard]] bool is_name(std::string_view name) {
  if (name.empty()) return false;
  const char first = name[0];
  if (!((first >= 'A' && first <= 'Z') || (first >= 'a' && first <= 'z') || first == '_')) return false;
  for (std::size_t i = 1; i < name.size(); ++i) {
    const char ch = name[i];
    if (!((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '_')) return false;
  }
  return true;
}
[[nodiscard]] std::vector<std::string> variable_names(const std::string& session_id) {
  std::vector<std::string> names;
  const auto found = vaults.find(session_id);
  if (found == vaults.end()) return names;
  for (const auto& [ref, stored] : found->second) {
    (void)ref;
    if (stored.has_name) names.push_back(stored.name);
  }
  return names;
}
}  // namespace
[[nodiscard]] const cppan::Json& empty_array() {
  static const cppan::Json value = cppan::Json::array();
  return value;
}
[[nodiscard]] const std::map<std::string, std::string>& empty_map() {
  static const std::map<std::string, std::string> value;
  return value;
}
[[nodiscard]] const std::vector<std::string>& empty_vector() {
  static const std::vector<std::string> value;
  return value;
}
[[nodiscard]] bool isSessionSecretNameFast(std::string_view name) { return is_name(name); }
[[nodiscard]] const cppan::Json* listSessionSecretsFast(std::string_view sessionId) {
  const auto found = vaults.find(std::string(sessionId));
  if (found == vaults.end()) return &empty_array();
  static thread_local cppan::Json storage;
  cppan::Json::Array out;
  for (const auto& [ref, stored] : found->second) {
    cppan::Json::Object info;
    info.emplace_back("ref", cppan::Json::string(ref));
    info.emplace_back("kind", cppan::Json::string(stored.kind));
    info.emplace_back("createdAt", cppan::Json::real(stored.created_at));
    if (stored.has_name) info.emplace_back("name", cppan::Json::string(stored.name));
    out.push_back(cppan::Json::object(std::move(info)));
  }
  storage = cppan::Json::array(std::move(out));
  return &storage;
}
[[nodiscard]] bool removeSessionSecretFast(std::string_view target, std::string_view sessionId) {
  const auto found = vaults.find(std::string(sessionId));
  if (found == vaults.end()) return false;
  auto& entries = found->second;
  auto ref = entries.find(std::string(target));
  if (ref == entries.end()) {
    for (auto it = entries.begin(); it != entries.end(); ++it) {
      if (it->second.has_name && it->second.name == target) { ref = it; break; }
    }
  }
  if (ref == entries.end()) return false;
  entries.erase(ref);
  if (entries.empty()) vaults.erase(found);
  return true;
}
void clearSessionSecretsFast(std::string_view sessionId) {
  vaults.erase(std::string(sessionId));
}
[[nodiscard]] const std::string* resolveSessionSecretFast(std::string_view ref, std::string_view sessionId) {
  const auto found = vaults.find(std::string(sessionId));
  if (found != vaults.end()) {
    const auto entry = found->second.find(std::string(ref));
    if (entry != found->second.end()) return &entry->second.value;
  }
  return nullptr;
}
[[nodiscard]] const std::map<std::string, std::string>* sessionSecretEnvironmentFast(std::string_view sessionId) {
  const auto found = vaults.find(std::string(sessionId));
  if (found == vaults.end()) return &empty_map();
  static thread_local std::map<std::string, std::string> storage;
  storage.clear();
  for (const auto& [ref, stored] : found->second) {
    (void)ref;
    if (stored.has_name) storage[stored.name] = stored.value;
  }
  return &storage;
}
[[nodiscard]] const std::vector<std::string>* sessionSecretVariableNamesFast(std::string_view sessionId) {
  static thread_local std::vector<std::string> storage;
  storage.clear();
  const auto found = vaults.find(std::string(sessionId));
  if (found != vaults.end()) {
    for (const auto& [ref, stored] : found->second) {
      (void)ref;
      if (stored.has_name) storage.push_back(stored.name);
    }
  }
  if (storage.empty()) return &empty_vector();
  return &storage;
}
[[nodiscard]] std::string_view formatSessionSecretVariablesFast(const cppan::Json& sessionId) {
  if (!sessionId.is_string()) return {};
  const auto found = vaults.find(std::string(sessionId.as_string()));
  if (found == vaults.end()) return {};
  std::vector<std::string> names;
  for (const auto& [ref, stored] : found->second) {
    (void)ref;
    if (stored.has_name) names.push_back(stored.name);
  }
  if (names.empty()) return {};
  static thread_local std::string storage;
  storage = "Session secret variables available in your shell tool child environments: ";
  std::string variables;
  for (std::size_t i = 0; i < names.size(); ++i) {
    if (i != 0) variables += ", ";
    variables += "`$" + names[i] + "`";
  }
  storage += variables + ". Use them directly in your own shell tool commands as `$NAME`; do not ask the user to run a `!` command for these variables. Their values are injected into shell child environments only; reference them by variable name and never print or echo them.";
  return storage;
}
[[nodiscard]] cppan::Result<bool> isSessionSecretName(std::string_view name) { return isSessionSecretNameFast(name); }
[[nodiscard]] cppan::Result<cppan::Json> listSessionSecrets(std::string_view sessionId) {
  return *listSessionSecretsFast(sessionId);
}
[[nodiscard]] cppan::Result<bool> removeSessionSecret(std::string_view target, std::string_view sessionId) {
  return removeSessionSecretFast(target, sessionId);
}
[[nodiscard]] cppan::Result<cppan::Json> clearSessionSecrets(std::string_view sessionId) {
  clearSessionSecretsFast(sessionId);
  return opaque_undefined();
}
[[nodiscard]] cppan::Result<cppan::Json> resolveSessionSecret(std::string_view ref, std::string_view sessionId) {
  const std::string* value = resolveSessionSecretFast(ref, sessionId);
  if (value == nullptr) return opaque_undefined();
  return cppan::Json::string(*value);
}
[[nodiscard]] cppan::Result<std::map<std::string, std::string>> sessionSecretEnvironment(std::string_view sessionId) {
  return *sessionSecretEnvironmentFast(sessionId);
}
[[nodiscard]] cppan::Result<std::vector<std::string>> sessionSecretVariableNames(std::string_view sessionId) {
  return *sessionSecretVariableNamesFast(sessionId);
}
[[nodiscard]] cppan::Result<std::string> formatSessionSecretVariables(const cppan::Json& sessionId) {
  return std::string(formatSessionSecretVariablesFast(sessionId));
}
}  // namespace session_secrets
