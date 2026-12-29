// Port of src.tools.browser.browser (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <filesystem>
#include <fstream>
#include <optional>
#include <sstream>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module browser;
namespace browser {
namespace {
using cppan::Json;
constexpr std::string_view DEFAULT_ENDPOINT = "http://127.0.0.1:9222";
[[nodiscard]] bool is_ws(char ch) {
  return ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' || ch == '\v' || ch == '\f';
}
[[nodiscard]] std::string trim_ascii(std::string_view text) {
  std::size_t start = 0, end = text.size();
  while (start < end && is_ws(text[start])) ++start;
  while (end > start && is_ws(text[end - 1])) --end;
  return std::string(text.substr(start, end - start));
}
[[nodiscard]] std::string normalize_posix(std::string_view path) {
  const bool absolute = !path.empty() && path.front() == '/';
  std::vector<std::string> segments;
  for (std::size_t start = 0; start <= path.size();) {
    const std::size_t slash = path.find('/', start);
    const std::string seg = slash == std::string_view::npos
        ? std::string(path.substr(start))
        : std::string(path.substr(start, slash - start));
    if (seg == "..") {
      if (!segments.empty() && segments.back() != "..") segments.pop_back();
      else if (!absolute) segments.push_back("..");
    } else if (!seg.empty() && seg != ".") {
      segments.push_back(seg);
    }
    if (slash == std::string_view::npos) break;
    start = slash + 1;
  }
  if (absolute) {
    std::string out = "/";
    for (std::size_t i = 0; i < segments.size(); ++i) {
      if (i != 0) out.push_back('/');
      out += segments[i];
    }
    return out;
  }
  if (segments.empty()) return ".";
  std::string out;
  for (std::size_t i = 0; i < segments.size(); ++i) {
    if (i != 0) out.push_back('/');
    out += segments[i];
  }
  return out;
}
[[nodiscard]] bool valid_http_url(std::string_view endpoint) {
  return endpoint.starts_with("http://") || endpoint.starts_with("https://");
}
[[nodiscard]] Json result(const std::string& endpoint, std::vector<std::string> errors) {
  Json::Object config;
  config.emplace_back("endpoint", Json::string(endpoint));
  Json::Array messages;
  for (std::string& error : errors) messages.push_back(Json::string(std::move(error)));
  Json::Object out;
  out.emplace_back("config", Json::object(std::move(config)));
  out.emplace_back("errors", Json::array(std::move(messages)));
  return Json::object(std::move(out));
}
[[nodiscard]] Json error_result(std::string message) {
  return result(std::string(DEFAULT_ENDPOINT), std::vector<std::string>{std::move(message)});
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> browserConfigPath(std::string_view home) {
  std::string combined(home);
  if (!combined.empty()) combined.push_back('/');
  combined += ".dsh-pi/browser.json";
  return normalize_posix(combined);
}
[[nodiscard]] cppan::Result<cppan::Json> parseBrowserConfig(std::string_view text) {
  Json parsed;
  try {
    parsed = cppan::parse(text);
  } catch (const cppan::JsonError& error) {
    const std::string message = trim_ascii(text).empty() ? "Unexpected end of JSON input" : error.what();
    return error_result("browser.json is not valid JSON: " + message);
  } catch (...) {
    return error_result("browser.json is not valid JSON: Unexpected end of JSON input");
  }
  const Json* endpoint = parsed.is_object() ? parsed.find("endpoint") : nullptr;
  if (endpoint != nullptr) {
    if (!endpoint->is_string() || !valid_http_url(endpoint->as_string())) {
      return error_result("\"endpoint\" must be an http(s) URL");
    }
    return result(endpoint->as_string(), {});
  }
  return result(std::string(DEFAULT_ENDPOINT), {});
}

[[nodiscard]] cppan::Result<cppan::Json> readBrowserConfig(std::string_view home, const cppan::Json& env) {
  std::optional<std::string> from_env;
  if (env.is_object()) {
    const Json* value = env.find("DSH_BROWSER_ENDPOINT");
    if (value != nullptr && value->is_string()) from_env = value->as_string();
  } else if (env.is_null() || (env.is_object() && env.find("$opaque") != nullptr)) {
    if (const char* raw = std::getenv("DSH_BROWSER_ENDPOINT")) from_env = raw;
  }
  if (from_env.has_value() && valid_http_url(*from_env)) {
    Json::Object out;
    out.emplace_back("endpoint", Json::string(*from_env));
    return Json::object(std::move(out));
  }
  const std::string path = browserConfigPath(home).value();
  std::error_code ec;
  const std::string default_endpoint(DEFAULT_ENDPOINT);
  if (!std::filesystem::exists(path, ec)) {
    Json::Object out;
    out.emplace_back("endpoint", Json::string(default_endpoint));
    return Json::object(std::move(out));
  }
  std::ifstream input(path, std::ios::binary);
  if (!input) {
    Json::Object out;
    out.emplace_back("endpoint", Json::string(default_endpoint));
    return Json::object(std::move(out));
  }
  std::ostringstream buffer;
  buffer << input.rdbuf();
  const auto parsed = parseBrowserConfig(buffer.str());
  const Json* config = parsed.has_value() && parsed->is_object() ? parsed->find("config") : nullptr;
  const Json* endpoint = config != nullptr && config->is_object() ? config->find("endpoint") : nullptr;
  if (config != nullptr && config->is_object() && endpoint != nullptr && endpoint->is_string()) return *config;
  Json::Object out;
  out.emplace_back("endpoint", Json::string(default_endpoint));
  return Json::object(std::move(out));
}

}  // namespace browser
