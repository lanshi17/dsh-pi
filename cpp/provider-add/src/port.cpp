// Port of src.shared.providers.provider-add (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module provider_add;
namespace provider_add {
namespace {
using cppan::Json;
constexpr std::string_view USAGE =
    "Usage: /provider add <name> --base-url <url> --model <id> [--api <protocol>] [--api-key-env <ENV>] [--display <name>] [--context <tokens>] [--max-tokens <tokens>]";
[[nodiscard]] bool is_ws(std::uint32_t cp) {
  return cp == 0x09 || cp == 0x0A || cp == 0x0B || cp == 0x0C || cp == 0x0D || cp == 0x20 || cp == 0xA0 ||
         cp == 0x1680 || cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 ||
         cp == 0xFEFF || (cp >= 0x2000 && cp <= 0x200A);
}
[[nodiscard]] std::optional<std::uint32_t> decode_utf8(std::string_view text, std::size_t& index) {
  if (index >= text.size()) return std::nullopt;
  const unsigned char first = static_cast<unsigned char>(text[index]);
  const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2
                          : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 0;
  if (length == 0 || index + length > text.size()) return std::nullopt;
  std::uint32_t cp = length == 1 ? static_cast<std::uint32_t>(first)
                   : static_cast<std::uint32_t>(first & (length == 2 ? 0x1F : length == 3 ? 0x0F : 0x07));
  for (std::size_t offset = 1; offset < length; ++offset) {
    const unsigned char next = static_cast<unsigned char>(text[index + offset]);
    if ((next & 0xC0) != 0x80) return std::nullopt;
    cp = (cp << 6) | static_cast<std::uint32_t>(next & 0x3F);
  }
  index += length;
  return cp;
}
[[nodiscard]] std::string trim_js(std::string_view text) {
  std::size_t begin = 0;
  while (begin < text.size()) {
    std::size_t next = begin;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value() || !is_ws(*cp)) break;
    begin = next;
  }
  std::size_t end = text.size();
  while (end > begin) {
    std::size_t start = end - 1;
    while (start > begin && (static_cast<unsigned char>(text[start]) & 0xC0) == 0x80) --start;
    std::size_t next = start;
    const auto cp = decode_utf8(text, next);
    if (cp.has_value() && next == end && is_ws(*cp)) end = start;
    else break;
  }
  return std::string(text.substr(begin, end - begin));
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
[[nodiscard]] Json error_result(std::string message) {
  return Json::object({{"error", Json::string(std::move(message))}});
}
[[nodiscard]] cppan::PortError type_error(std::string message) { return cppan::PortError{"TypeError", std::move(message)}; }
[[nodiscard]] bool has_whitespace(std::string_view value) {
  std::size_t index = 0;
  while (index < value.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(value, next);
    if (cp.has_value() && is_ws(*cp)) return true;
    index = cp.has_value() ? next : index + 1;
  }
  return false;
}
[[nodiscard]] bool valid_port(std::string_view port) {
  if (port.empty()) return false;
  for (const char ch : port) if (ch < '0' || ch > '9') return false;
  const unsigned long value = std::strtoul(std::string(port).c_str(), nullptr, 10);
  return value <= 65535;
}
[[nodiscard]] bool valid_provider_url(std::string_view value) {
  std::string_view rest;
  if (value.starts_with("http://")) rest = value.substr(7);
  else if (value.starts_with("https://")) rest = value.substr(8);
  else return false;
  if (rest.empty() || has_whitespace(value)) return false;
  const std::size_t authority_end = rest.find_first_of("/?#");
  const std::string_view authority = authority_end == std::string_view::npos ? rest : rest.substr(0, authority_end);
  if (authority.empty()) return false;
  std::string_view hostport = authority;
  const std::size_t at = authority.rfind('@');
  if (at != std::string_view::npos) {
    const std::string_view credentials = authority.substr(0, at);
    const std::size_t colon = credentials.find(':');
    const std::string_view user = colon == std::string_view::npos ? credentials : credentials.substr(0, colon);
    const std::string_view pass = colon == std::string_view::npos ? std::string_view{} : credentials.substr(colon + 1);
    if (!user.empty() || !pass.empty()) return false;
    hostport = authority.substr(at + 1);
    if (hostport.empty()) return false;
  }
  if (hostport.starts_with('[')) {
    const std::size_t close = hostport.find(']');
    if (close == std::string_view::npos || close <= 1) return false;
    if (close + 1 < hostport.size()) {
      if (hostport[close + 1] != ':' || !valid_port(hostport.substr(close + 2))) return false;
    }
  } else {
    const std::size_t colon = hostport.rfind(':');
    if (colon != std::string_view::npos) {
      if (hostport.find(':') != colon || !valid_port(hostport.substr(colon + 1))) return false;
      hostport = hostport.substr(0, colon);
    }
    if (hostport.empty()) return false;
  }
  const std::size_t tail_start = authority_end == std::string_view::npos ? rest.size() : authority_end;
  const std::string_view tail = rest.substr(tail_start);
  const std::size_t hash = tail.find('#');
  if (hash != std::string_view::npos && hash + 1 < tail.size()) return false;
  const std::size_t query = tail.find('?');
  if (query != std::string_view::npos) {
    const std::size_t end = hash != std::string_view::npos && hash > query ? hash : tail.size();
    if (query + 1 < end) return false;
  }
  return true;
}
[[nodiscard]] bool valid_route_name(std::string_view name) {
  if (name.empty()) return false;
  auto ok_first = [](char ch) { return (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9'); };
  if (!ok_first(name[0])) return false;
  for (const char ch : name) {
    if (!ok_first(ch) && ch != '-') return false;
  }
  return true;
}
[[nodiscard]] bool valid_env_name(std::string_view name) {
  if (name.empty()) return false;
  auto first = [](char ch) { return (ch >= 'A' && ch <= 'Z') || ch == '_'; };
  auto rest = [](char ch) { return (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch == '_'; };
  if (!first(name[0])) return false;
  for (std::size_t i = 1; i < name.size(); ++i) if (!rest(name[i])) return false;
  return true;
}
[[nodiscard]] std::vector<std::string> tokenize(std::string_view raw) {
  std::vector<std::string> tokens;
  std::string current;
  char quote = 0;
  std::size_t index = 0;
  while (index < raw.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(raw, next);
    const std::size_t width = cp.has_value() ? next - index : 1;
    const char ch = raw[index];
    if (quote != 0) {
      if (ch == quote) quote = 0;
      else current.append(raw.substr(index, width));
      index += width;
      continue;
    }
    if (ch == '"' || ch == '\'') { quote = ch; index += 1; continue; }
    if (cp.has_value() && is_ws(*cp)) {
      if (!current.empty()) { tokens.push_back(std::move(current)); current.clear(); }
      index = next;
      continue;
    }
    current.append(raw.substr(index, width));
    index += width;
  }
  if (!current.empty()) tokens.push_back(std::move(current));
  return tokens;
}
[[nodiscard]] std::optional<double> positive_int(std::string_view value) {
  const std::string trimmed = trim_js(value);
  if (trimmed.empty()) return std::nullopt;
  char* end = nullptr;
  const double parsed = std::strtod(trimmed.c_str(), &end);
  if (end == trimmed.c_str() || *end != '\0') return std::nullopt;
  if (!std::isfinite(parsed) || std::trunc(parsed) != parsed || parsed <= 0 || parsed > 9007199254740991.0) return std::nullopt;
  return parsed;
}
[[nodiscard]] const Json& catalog() {
  static const Json value = []() -> Json {
    std::error_code ec;
    std::filesystem::path base;
    const auto exe = std::filesystem::read_symlink("/proc/self/exe", ec);
    if (!ec) {
      const auto root = exe.parent_path().parent_path().parent_path().parent_path();
      if (std::filesystem::exists(root / "providers.json", ec)) base = root;
    }
    if (base.empty()) {
      const char* pwd = std::getenv("PWD");
      if (pwd != nullptr && *pwd != '\0') {
        base = std::filesystem::path(pwd).lexically_normal();
        if (ec) base = std::filesystem::absolute(pwd, ec);
      }
    }
    if (base.empty()) base = std::filesystem::current_path(ec);
    std::ifstream input{base / "providers.json", std::ios::binary};
    if (!input) return Json::array();
    const std::string content((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
    try {
      Json parsed = cppan::parse(content);
      if (!parsed.is_array()) return Json::array();
      return parsed;
    } catch (...) {
      return Json::array();
    }
  }();
  return value;
}
[[nodiscard]] bool truthy(const Json* value) {
  if (value == nullptr || value->is_null()) return false;
  if (value->is_bool()) return value->as_bool();
  if (value->is_number()) return value->as_number() != 0.0;
  if (value->is_string()) return !value->as_string().empty();
  return true;
}
[[nodiscard]] std::string normalized_endpoint(std::string_view base) {
  if (base.ends_with("/v1/")) return std::string(base.substr(0, base.size() - 4));
  if (base.ends_with("/v1")) return std::string(base.substr(0, base.size() - 3));
  if (base.ends_with("/")) return std::string(base.substr(0, base.size() - 1));
  return std::string(base);
}
[[nodiscard]] std::optional<Json> find_defaults(const Json* api, const Json* base_url, std::string_view api_name,
                                               std::string_view protocol) {
  if (api == nullptr || !api->is_string() || api->as_string() != api_name) return std::nullopt;
  if (base_url == nullptr || !base_url->is_string()) return std::nullopt;
  const std::string base = normalized_endpoint(base_url->as_string());
  for (const Json& row : catalog().as_array()) {
    if (!row.is_object()) continue;
    const Json* row_api = row.find("api");
    const Json* row_base = row.find("baseUrl");
    if (row_api == nullptr || !row_api->is_string() || row_api->as_string() != api_name) continue;
    if (row_base == nullptr || !row_base->is_string() || row_base->as_string() != base) continue;
    const Json* defaults = row.find(protocol);
    if (!truthy(defaults)) continue;
    return *defaults;
  }
  return std::nullopt;
}
[[nodiscard]] std::optional<Json> provider_defaults(const Json* api, const Json* base_url) {
  auto found = find_defaults(api, base_url, "openai-responses", "responses");
  if (!found) found = find_defaults(api, base_url, "anthropic-messages", "anthropic");
  return found;
}
void set_field(Json::Object& object, std::string_view name, const Json& value) {
  for (auto& [key, existing] : object) {
    if (key == name) { existing = value; return; }
  }
  object.emplace_back(std::string(name), value);
}
}  // namespace
[[nodiscard]] cppan::Result<bool> validProviderUrl(std::string_view value) {
  return valid_provider_url(value);
}
[[nodiscard]] cppan::Result<cppan::Json> parseProviderAdd(const cppan::Json& raw) {
  std::vector<std::string> tokens;
  if (raw.is_string()) tokens = tokenize(trim_js(raw.as_string()));
  else if (raw.is_array()) {
    for (const Json& item : raw.as_array()) if (item.is_string()) tokens.push_back(item.as_string());
  } else if (raw.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'length')"));
  }
  std::vector<std::string> positional;
  std::vector<std::pair<std::string, std::string>> flags;
  auto has_flag = [&](std::string_view name) {
    for (const auto& [key, value] : flags) { (void)value; if (key == name) return true; }
    return false;
  };
  auto flag_value = [&](std::string_view name) -> std::optional<std::string> {
    for (const auto& [key, value] : flags) if (key == name) return value;
    return std::nullopt;
  };
  for (std::size_t index = 0; index < tokens.size(); ++index) {
    const std::string& token = tokens[index];
    if (!token.starts_with("--")) { positional.push_back(token); continue; }
    const std::string name = token.substr(2);
    if (name == "default") {
      if (has_flag(name)) return error_result("--default appears twice.");
      flags.emplace_back(name, "true");
      continue;
    }
    const bool missing = index + 1 >= tokens.size() || tokens[index + 1].starts_with("--");
    if (missing) return error_result("--" + name + " needs a value. " + std::string(USAGE));
    if (has_flag(name)) return error_result("--" + name + " appears twice.");
    flags.emplace_back(name, tokens[index + 1]);
    ++index;
  }
  if (positional.size() != 1) return error_result("Name the route exactly once. " + std::string(USAGE));
  const std::string name = positional[0];
  if (!valid_route_name(name)) return error_result("Route names are lower-case letters, digits and dashes: \"" + name + "\".");
  const auto base_url = flag_value("base-url");
  if (!base_url) return error_result("--base-url is required. " + std::string(USAGE));
  if (!valid_provider_url(*base_url)) return error_result("--base-url must be an http(s) URL without credentials, query or fragment.");
  const auto model = flag_value("model");
  if (!model || trim_js(*model).empty()) return error_result("--model is required. " + std::string(USAGE));
  const std::string api = flag_value("api").value_or("openai-completions");
  const auto api_key_env = flag_value("api-key-env");
  if (api_key_env && !valid_env_name(*api_key_env)) {
    return error_result("--api-key-env must be an upper-case environment variable: \"" + *api_key_env + "\".");
  }
  std::optional<double> context_window;
  if (const auto context = flag_value("context")) {
    context_window = positive_int(*context);
    if (!context_window) return error_result("--context needs a positive integer");
  }
  std::optional<double> max_tokens;
  if (const auto max = flag_value("max-tokens")) {
    max_tokens = positive_int(*max);
    if (!max_tokens) return error_result("--max-tokens needs a positive integer");
  }
  static const std::vector<std::string> known = {"base-url", "model", "api", "api-key-env",
                                                 "display", "context", "max-tokens", "default"};
  for (const auto& [flag, value] : flags) {
    (void)value;
    bool allowed = false;
    for (const std::string& item : known) if (item == flag) { allowed = true; break; }
    if (!allowed) return error_result("Unknown flag --" + flag + ". " + std::string(USAGE));
  }
  Json::Object profile;
  profile.emplace_back("name", Json::string(name));
  if (const auto display = flag_value("display")) profile.emplace_back("displayName", Json::string(*display));
  if (api_key_env) profile.emplace_back("apiKeyEnv", Json::string(*api_key_env));
  profile.emplace_back("api", Json::string(api));
  profile.emplace_back("baseURL", Json::string(*base_url));
  profile.emplace_back("model", Json::string(*model));
  if (context_window) profile.emplace_back("contextWindow", Json::real(*context_window));
  if (max_tokens) profile.emplace_back("maxTokens", Json::real(*max_tokens));
  if (has_flag("default")) profile.emplace_back("asDefault", Json::boolean(true));
  return Json::object({{"profile", Json::object(std::move(profile))}});
}
[[nodiscard]] cppan::Result<cppan::Json> providerSettingsValue(const cppan::Json& profile) {
  if (!profile.is_object()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'catalog')"));
  const Json* catalog_flag = profile.find("catalog");
  const Json* display = profile.find("displayName");
  const Json* api_key_env = profile.find("apiKeyEnv");
  if (catalog_flag != nullptr && catalog_flag->is_bool() && catalog_flag->as_bool()) {
    Json::Object result;
    if (display != nullptr) result.emplace_back("displayName", *display);
    if (api_key_env != nullptr) result.emplace_back("apiKeyEnv", *api_key_env);
    return js_numbers(Json::object(std::move(result)));
  }
  const Json* api = profile.find("api");
  const Json* base_url = profile.find("baseURL");
  const Json* model = profile.find("model");
  const auto defaults = provider_defaults(api, base_url);
  std::vector<Json> entries;
  if (defaults && truthy(profile.find("presetModels"))) {
    const Json* models = defaults->find("models");
    if (models != nullptr && models->is_array()) {
      for (const Json& item : models->as_array()) entries.push_back(item);
    }
  } else {
    Json::Object entry;
    entry.emplace_back("id", model != nullptr ? *model : Json::null());
    entries.push_back(Json::object(std::move(entry)));
  }
  Json::Array models;
  for (const Json& entry : entries) {
    const Json* id_field = entry.is_object() ? entry.find("id") : nullptr;
    const std::string id = id_field != nullptr && id_field->is_string() ? id_field->as_string() : "";
    bool known_model = false;
    if (defaults) {
      const Json* default_models = defaults->find("models");
      if (default_models != nullptr && default_models->is_array()) {
        for (const Json& candidate : default_models->as_array()) {
          const Json* candidate_id = candidate.is_object() ? candidate.find("id") : nullptr;
          if (candidate_id != nullptr && candidate_id->is_string() && candidate_id->as_string() == id) {
            known_model = true;
            break;
          }
        }
      }
    }
    Json::Object item;
    item.emplace_back("id", Json::string(id));
    if (known_model) {
      const Json* context = defaults->find("contextWindow");
      const Json* reasoning = defaults->find("reasoningEfforts");
      if (context != nullptr) item.emplace_back("contextWindow", *context);
      if (reasoning != nullptr && reasoning->is_object()) {
        Json::Object efforts;
        for (const auto& [key, value] : reasoning->as_object()) efforts.emplace_back(key, value);
        item.emplace_back("reasoningEfforts", Json::object(std::move(efforts)));
      }
      item.emplace_back("input", Json::array({Json::string("text"), Json::string("image")}));
    }
    if (const Json* context = profile.find("contextWindow")) set_field(item, "contextWindow", *context);
    if (const Json* max_tokens = profile.find("maxTokens")) set_field(item, "maxTokens", *max_tokens);
    models.push_back(Json::object(std::move(item)));
  }
  Json::Object result;
  if (display != nullptr) result.emplace_back("displayName", *display);
  if (api_key_env != nullptr) result.emplace_back("apiKeyEnv", *api_key_env);
  if (api != nullptr) result.emplace_back("api", *api);
  if (base_url != nullptr) result.emplace_back("baseURL", *base_url);
  result.emplace_back("models", Json::array(std::move(models)));
  return js_numbers(Json::object(std::move(result)));
}
[[nodiscard]] bool validProviderUrlFast(std::string_view value) {
  if (value.empty()) return false;
  const cppan::Result<bool> built = validProviderUrl(value);
  if (!built.has_value()) throw built.error();
  return *built;
}
[[nodiscard]] const cppan::Json* parseProviderAddFast(const cppan::Json& raw) {
  if (raw.is_string() && raw.as_string().empty()) {
    static const cppan::Json value = []() {
      const cppan::Result<cppan::Json> built = parseProviderAdd(cppan::Json::string(""));
      return built.has_value() ? *built : cppan::Json::object();
    }();
    return &value;
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = parseProviderAdd(raw);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] const cppan::Json* providerSettingsValueFast(const cppan::Json& profile) {
  if (profile.is_object()) {
    const cppan::Json* catalog = profile.find("catalog");
    if (catalog != nullptr && catalog->is_bool() && catalog->as_bool() &&
        profile.find("displayName") == nullptr && profile.find("apiKeyEnv") == nullptr) {
      static const cppan::Json value = cppan::Json::object();
      return &value;
    }
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = providerSettingsValue(profile);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
}  // namespace provider_add
