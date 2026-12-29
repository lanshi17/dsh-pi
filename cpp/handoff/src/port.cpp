// Port of src.terminal.chat.session.handoff (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module handoff;
namespace handoff {
namespace {
using cppan::Json;
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
[[nodiscard]] cppan::PortError error(std::string message) {
  return cppan::PortError{"Error", std::move(message)};
}
[[nodiscard]] std::string js_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_string()) return value->as_string();
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_number()) {
    const double n = value->as_number();
    if (std::trunc(n) == n && std::fabs(n) < 1e15) return std::to_string(static_cast<std::int64_t>(n));
    return std::to_string(n);
  }
  if (value->is_array()) return "";
  return "[object Object]";
}
[[nodiscard]] std::string_view trim_ascii(std::string_view text) {
  auto space = [](char ch) { return ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' || ch == '\f' || ch == '\v'; };
  std::size_t begin = 0, end = text.size();
  while (begin < end && space(text[begin])) ++begin;
  while (end > begin && space(text[end - 1])) --end;
  return text.substr(begin, end - begin);
}
[[nodiscard]] std::string dirname_node(std::string_view path) {
  if (path.empty()) return ".";
  std::size_t end = path.size();
  while (end > 1 && path[end - 1] == '/') --end;
  const std::string trimmed(path.substr(0, end));
  if (trimmed == "/") return "/";
  const std::size_t slash = trimmed.rfind('/');
  if (slash == std::string::npos) return ".";
  if (slash == 0) return "/";
  return trimmed.substr(0, slash);
}
[[nodiscard]] bool path_escaping(std::string_view file) {
  if (file.empty() || file.starts_with('~') || file == "..") return true;
  std::size_t start = 0;
  while (start <= file.size()) {
    const std::size_t slash = file.find('/', start);
    const std::string_view segment = slash == std::string_view::npos ? file.substr(start)
                                                                     : file.substr(start, slash - start);
    if (segment == "..") return true;
    if (slash == std::string_view::npos) break;
    start = slash + 1;
  }
  return false;
}
[[nodiscard]] cppan::Result<Json> write_handoff(std::string_view file, const Json& request) {
  const std::string root = dirname_node(file);
  if (path_escaping(file)) {
    return cppan::unexpected(error("Path must stay inside the data directory: " + root));
  }
  const std::string path(file);
  std::error_code ec;
  const std::filesystem::path target(path);
  if (!target.parent_path().empty()) std::filesystem::create_directories(target.parent_path(), ec);
  if (ec) return cppan::unexpected(error("Path must stay inside the data directory: " + root));
  std::ofstream out(target, std::ios::binary | std::ios::trunc);
  if (!out) return cppan::unexpected(error("Path must stay inside the data directory: " + root));
  out << cppan::dump(request) << '\n';
  return opaque_undefined();
}
}  // namespace
[[nodiscard]] std::string_view handoffFileFromEnvFast(const cppan::Json& env) {
  if (env.is_null()) throw type_error("Cannot read properties of null (reading 'DSH_PI_HANDOFF_FILE')");
  if (!env.is_object()) return {};
  const Json* value = env.find("DSH_PI_HANDOFF_FILE");
  if (value == nullptr || value->is_null() || !value->is_string()) return {};
  return trim_ascii(value->as_string());
}
[[nodiscard]] cppan::Result<cppan::Json> handoffFileFromEnv(const cppan::Json& env) {
  try {
    const std::string_view trimmed = handoffFileFromEnvFast(env);
    if (trimmed.empty()) return opaque_undefined();
    return Json::string(std::string(trimmed));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
[[nodiscard]] cppan::Result<cppan::Json> writeRestoreHandoff(std::string_view file, std::string_view backup) {
  return write_handoff(file, Json::object({{"kind", Json::string("restore")}, {"backup", Json::string(std::string(backup))}}));
}
[[nodiscard]] cppan::Result<cppan::Json> writeResumeHandoff(std::string_view file, const cppan::Json& target) {
  if (!target.is_object()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'id')"));
  }
  Json::Object request;
  request.emplace_back("kind", Json::string("resume"));
  request.emplace_back("id", Json::string(js_string(target.find("id"))));
  const Json* cwd = target.find("cwd");
  if (cwd != nullptr) request.emplace_back("cwd", *cwd);
  return write_handoff(file, Json::object(std::move(request)));
}
[[nodiscard]] cppan::Result<cppan::Json> writeNewSessionHandoff(std::string_view file, std::string_view cwd) {
  return write_handoff(file, Json::object({{"kind", Json::string("new")}, {"cwd", Json::string(std::string(cwd))}}));
}
[[nodiscard]] cppan::Result<cppan::Json> writeUpdateHandoff(std::string_view file, const cppan::Json& target) {
  if (!target.is_object()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'id')"));
  }
  Json::Object request;
  request.emplace_back("kind", Json::string("update"));
  request.emplace_back("id", Json::string(js_string(target.find("id"))));
  const Json* cwd = target.find("cwd");
  if (cwd != nullptr) request.emplace_back("cwd", *cwd);
  const Json* version = target.find("target");
  if (version != nullptr) request.emplace_back("target", *version);
  return write_handoff(file, Json::object(std::move(request)));
}
}  // namespace handoff
