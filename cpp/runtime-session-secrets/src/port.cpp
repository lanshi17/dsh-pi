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
[[nodiscard]] cppan::Result<bool> isSessionSecretName(std::string_view name) {
  return is_name(name);
}
[[nodiscard]] cppan::Result<cppan::Json> listSessionSecrets(std::string_view sessionId) {
  Json::Array out;
  const auto found = vaults.find(std::string(sessionId));
  if (found != vaults.end()) {
    for (const auto& [ref, stored] : found->second) {
      Json::Object info;
      info.emplace_back("ref", Json::string(ref));
      info.emplace_back("kind", Json::string(stored.kind));
      info.emplace_back("createdAt", Json::real(stored.created_at));
      if (stored.has_name) info.emplace_back("name", Json::string(stored.name));
      out.push_back(Json::object(std::move(info)));
    }
  }
  return Json::array(std::move(out));
}
[[nodiscard]] cppan::Result<bool> removeSessionSecret(std::string_view target, std::string_view sessionId) {
  const auto found = vaults.find(std::string(sessionId));
  if (found == vaults.end()) return false;
  auto& entries = found->second;
  auto ref = entries.find(std::string(target));
  if (ref == entries.end()) {
    for (auto it = entries.begin(); it != entries.end(); ++it) {
      if (it->second.has_name && it->second.name == target) {
        ref = it;
        break;
      }
    }
  }
  if (ref == entries.end()) return false;
  entries.erase(ref);
  if (entries.empty()) vaults.erase(found);
  return true;
}
[[nodiscard]] cppan::Result<cppan::Json> clearSessionSecrets(std::string_view sessionId) {
  vaults.erase(std::string(sessionId));
  return opaque_undefined();
}
[[nodiscard]] cppan::Result<cppan::Json> resolveSessionSecret(std::string_view ref, std::string_view sessionId) {
  const auto found = vaults.find(std::string(sessionId));
  if (found != vaults.end()) {
    const auto entry = found->second.find(std::string(ref));
    if (entry != found->second.end()) return Json::string(entry->second.value);
  }
  return opaque_undefined();
}
[[nodiscard]] cppan::Result<std::map<std::string, std::string>> sessionSecretEnvironment(std::string_view sessionId) {
  std::map<std::string, std::string> env;
  const auto found = vaults.find(std::string(sessionId));
  if (found == vaults.end()) return env;
  for (const auto& [ref, stored] : found->second) {
    (void)ref;
    if (stored.has_name) env[stored.name] = stored.value;
  }
  return env;
}
[[nodiscard]] cppan::Result<std::vector<std::string>> sessionSecretVariableNames(std::string_view sessionId) {
  return variable_names(std::string(sessionId));
}
[[nodiscard]] cppan::Result<std::string> formatSessionSecretVariables(const cppan::Json& sessionId) {
  if (!sessionId.is_string()) return std::string();
  const std::vector<std::string> names = variable_names(sessionId.as_string());
  if (names.empty()) return std::string();
  std::string variables;
  for (std::size_t i = 0; i < names.size(); ++i) {
    if (i != 0) variables += ", ";
    variables += "`$" + names[i] + "`";
  }
  return "Session secret variables available in your shell tool child environments: " + variables + ". " +
         "Use them directly in your own shell tool commands as `$NAME`; do not ask the user to run a `!` command for these variables. " +
         "Their values are injected into shell child environments only; reference them by variable name and never print or echo them.";
}
}  // namespace session_secrets
