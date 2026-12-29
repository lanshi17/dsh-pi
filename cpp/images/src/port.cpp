// Port of src.terminal.core.images (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <optional>
#include <pwd.h>
#include <string>
#include <string_view>
#include <unistd.h>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module images;
namespace images {
namespace {
using cppan::Json;
[[nodiscard]] bool is_space(char ch) {
  return ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' || ch == '\f' || ch == '\v';
}
[[nodiscard]] bool is_alnum(char ch) {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9');
}
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] std::string trim_ascii(std::string_view text) {
  std::size_t begin = 0, end = text.size();
  while (begin < end && is_space(text[begin])) ++begin;
  while (end > begin && is_space(text[end - 1])) --end;
  return std::string(text.substr(begin, end - begin));
}
struct Ref { std::string alt; std::string path; };
[[nodiscard]] std::optional<Ref> parse_image_line(std::string_view line) {
  std::size_t index = 0;
  while (index < line.size() && is_space(line[index])) ++index;
  if (!line.substr(index).starts_with("![")) return std::nullopt;
  index += 2;
  const std::size_t alt_end = line.find(']', index);
  if (alt_end == std::string_view::npos || alt_end + 1 >= line.size() || line[alt_end + 1] != '(') return std::nullopt;
  const std::string alt(line.substr(index, alt_end - index));
  index = alt_end + 2;
  const std::size_t path_start = index;
  while (index < line.size() && line[index] != ')' && !is_space(line[index])) ++index;
  if (index == path_start) return std::nullopt;
  const std::string path(line.substr(path_start, index - path_start));
  if (index < line.size() && is_space(line[index])) {
    while (index < line.size() && is_space(line[index])) ++index;
    if (index >= line.size() || line[index] != '"') return std::nullopt;
    const std::size_t title_end = line.find('"', index + 1);
    if (title_end == std::string_view::npos) return std::nullopt;
    index = title_end + 1;
  }
  if (index >= line.size() || line[index] != ')') return std::nullopt;
  ++index;
  while (index < line.size() && is_space(line[index])) ++index;
  if (index != line.size()) return std::nullopt;
  // Scheme check: reject URL-like protocols, but keep Windows drive paths.
  bool has_scheme = false;
  if (!path.empty() && ((path[0] >= 'a' && path[0] <= 'z') || (path[0] >= 'A' && path[0] <= 'Z'))) {
    for (std::size_t at = 1; at < path.size(); ++at) {
      const char ch = path[at];
      if (ch == ':') { has_scheme = true; break; }
      if (!is_alnum(ch) && ch != '+' && ch != '.' && ch != '-') break;
    }
  }
  if (has_scheme) {
    const bool drive = path.size() >= 3 && path[1] == ':' && (path[2] == '\\' || path[2] == '/');
    if (!drive) return std::nullopt;
  }
  return Ref{alt, path};
}
[[nodiscard]] std::string base_cwd() {
  std::error_code error;
  const char* pwd = std::getenv("PWD");
  if (pwd != nullptr && *pwd != '\0') {
    std::filesystem::path resolved = std::filesystem::path(pwd).lexically_normal();
    if (!error) return resolved.string();
    std::filesystem::path absolute = std::filesystem::absolute(pwd, error);
    if (!error) return absolute.string();
  }
  std::filesystem::path current = std::filesystem::current_path(error);
  return error ? std::string("/") : current.string();
}
[[nodiscard]] std::string normalize_absolute(std::string_view path) {
  std::vector<std::string> parts;
  std::size_t start = 0;
  while (start <= path.size()) {
    const std::size_t slash = path.find('/', start);
    const std::string segment = std::string(slash == std::string_view::npos ? path.substr(start)
                                                                           : path.substr(start, slash - start));
    if (segment == "..") {
      if (!parts.empty()) parts.pop_back();
    } else if (!segment.empty() && segment != ".") {
      parts.push_back(segment);
    }
    if (slash == std::string_view::npos) break;
    start = slash + 1;
  }
  std::string result = "/";
  for (std::size_t index = 0; index < parts.size(); ++index) {
    if (index > 0) result += "/";
    result += parts[index];
  }
  return result;
}
[[nodiscard]] std::string resolve_path(std::string_view first, std::string_view second) {
  if (second.starts_with('/')) return normalize_absolute(second);
  std::string joined;
  if (first.starts_with('/')) {
    joined = std::string(first) + "/" + std::string(second);
  } else if (!first.empty()) {
    joined = base_cwd() + "/" + std::string(first) + "/" + std::string(second);
  } else {
    joined = base_cwd() + "/" + std::string(second);
  }
  return normalize_absolute(joined);
}
[[nodiscard]] std::string home_directory() {
  auto env_value = [](const char* name) -> std::optional<std::string> {
    const char* value = std::getenv(name);
    if (value == nullptr) return std::nullopt;
    std::string trimmed = trim_ascii(value);
    if (trimmed.empty()) return std::nullopt;
    return trimmed;
  };
  if (const auto home = env_value("HOME")) return *home;
  if (const auto profile = env_value("USERPROFILE")) return *profile;
  if (const passwd* entry = getpwuid(getuid())) {
    if (entry->pw_dir != nullptr && *entry->pw_dir != '\0') return entry->pw_dir;
  }
  return "/";
}
[[nodiscard]] std::string resolve_image_path(std::string_view path, std::string_view cwd, std::string_view home) {
  if (path.starts_with("~/")) return resolve_path(home, path.substr(2));
  if (path.starts_with('/')) return std::string(path);
  return resolve_path(cwd, path);
}
[[nodiscard]] std::string encode_base64(std::string_view bytes) {
  static constexpr char alphabet[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::string out;
  out.reserve(((bytes.size() + 2) / 3) * 4);
  std::size_t index = 0;
  while (index + 3 <= bytes.size()) {
    const unsigned char a = static_cast<unsigned char>(bytes[index]);
    const unsigned char b = static_cast<unsigned char>(bytes[index + 1]);
    const unsigned char c = static_cast<unsigned char>(bytes[index + 2]);
    out.push_back(alphabet[a >> 2]);
    out.push_back(alphabet[((a & 3) << 4) | (b >> 4)]);
    out.push_back(alphabet[((b & 15) << 2) | (c >> 6)]);
    out.push_back(alphabet[c & 63]);
    index += 3;
  }
  if (index + 1 == bytes.size()) {
    const unsigned char a = static_cast<unsigned char>(bytes[index]);
    out.push_back(alphabet[a >> 2]);
    out.push_back(alphabet[(a & 3) << 4]);
    out.push_back('=');
    out.push_back('=');
  } else if (index + 2 == bytes.size()) {
    const unsigned char a = static_cast<unsigned char>(bytes[index]);
    const unsigned char b = static_cast<unsigned char>(bytes[index + 1]);
    out.push_back(alphabet[a >> 2]);
    out.push_back(alphabet[((a & 3) << 4) | (b >> 4)]);
    out.push_back(alphabet[(b & 15) << 2]);
    out.push_back('=');
  }
  return out;
}
[[nodiscard]] std::string mime_for(std::string_view extension) {
  if (extension == "png") return "image/png";
  if (extension == "jpg" || extension == "jpeg") return "image/jpeg";
  if (extension == "gif") return "image/gif";
  if (extension == "webp") return "image/webp";
  return "";
}
[[nodiscard]] double max_bytes_value(const Json& value) {
  if (value.is_null()) return 0.0;
  if (value.is_number()) return value.as_number();
  if (value.is_bool()) return value.as_bool() ? 1.0 : 0.0;
  return 0.0;
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> imageLine(std::string_view line) {
  const auto ref = parse_image_line(line);
  if (!ref) return opaque_undefined();
  return Json::object({{"alt", Json::string(ref->alt)}, {"path", Json::string(ref->path)}});
}
[[nodiscard]] cppan::Result<cppan::Json> splitImages(std::string_view text) {
  Json::Array parts;
  std::vector<std::string> buffer;
  auto flush = [&]() {
    if (buffer.empty()) return;
    std::string joined;
    for (std::size_t index = 0; index < buffer.size(); ++index) {
      if (index > 0) joined += "\n";
      joined += buffer[index];
    }
    parts.push_back(Json::object({{"kind", Json::string("markdown")}, {"text", Json::string(std::move(joined))}}));
    buffer.clear();
  };
  std::size_t start = 0;
  for (;;) {
    const std::size_t newline = text.find('\n', start);
    const std::string_view line = newline == std::string_view::npos ? text.substr(start)
                                                                    : text.substr(start, newline - start);
    const auto ref = parse_image_line(line);
    if (!ref) {
      buffer.emplace_back(line);
    } else {
      flush();
      parts.push_back(Json::object({{"kind", Json::string("image")}, {"text", Json::string(std::string(line))},
          {"ref", Json::object({{"alt", Json::string(ref->alt)}, {"path", Json::string(ref->path)}})}}));
    }
    if (newline == std::string_view::npos) break;
    start = newline + 1;
  }
  flush();
  return Json::array(std::move(parts));
}
[[nodiscard]] cppan::Result<std::string> resolveImagePath(std::string_view path, std::string_view cwd, std::string_view home) {
  return resolve_image_path(path, cwd, home);
}
[[nodiscard]] cppan::Result<cppan::Json> readLocalImage(std::string_view path, std::string_view cwd,
                                                       const cppan::Json& maxBytes) {
  const std::string absolute = resolve_image_path(path, cwd, home_directory());
  const std::size_t dot = absolute.rfind('.');
  if (dot == std::string::npos || dot + 1 >= absolute.size()) return opaque_undefined();
  std::string extension = absolute.substr(dot + 1);
  for (char& ch : extension) if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch + 32);
  for (const char ch : extension) if (!is_alnum(ch)) return opaque_undefined();
  const std::string mime = mime_for(extension);
  if (mime.empty()) return opaque_undefined();
  std::error_code error;
  const auto status = std::filesystem::status(absolute, error);
  if (error || !std::filesystem::is_regular_file(status)) return opaque_undefined();
  const double size = static_cast<double>(std::filesystem::file_size(absolute, error));
  if (error || size == 0.0 || size > max_bytes_value(maxBytes)) return opaque_undefined();
  std::ifstream file(absolute, std::ios::binary);
  if (!file) return opaque_undefined();
  const std::string bytes((std::istreambuf_iterator<char>(file)), std::istreambuf_iterator<char>());
  return Json::object({{"base64", Json::string(encode_base64(bytes))}, {"mime", Json::string(mime)},
                       {"filename", Json::string(absolute)}, {"bytes", Json::real(size)}});
}
[[nodiscard]] bool is_undefined_marker(const cppan::Json& value) {
  if (!value.is_object() || value.as_object().size() != 1) return false;
  const cppan::Json* marker = value.find("$opaque");
  return marker != nullptr && marker->is_string() && marker->as_string() == "undefined";
}
[[nodiscard]] const cppan::Json* imageLineFast(std::string_view line) {
  if (line.empty()) return nullptr;
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> result = imageLine(line);
  if (!result.has_value()) throw result.error();
  storage = *result;
  return is_undefined_marker(storage) ? nullptr : &storage;
}
[[nodiscard]] const cppan::Json* splitImagesFast(std::string_view text) {
  if (text.empty()) {
    static const cppan::Json value = cppan::Json::array({cppan::Json::object(
        {{"kind", cppan::Json::string("markdown")}, {"text", cppan::Json::string("")}})});
    return &value;
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> result = splitImages(text);
  if (!result.has_value()) throw result.error();
  storage = *result;
  return &storage;
}
[[nodiscard]] std::string_view resolveImagePathFast(std::string_view path, std::string_view cwd,
                                                    std::string_view home) {
  if (path.empty() && !cwd.empty() && cwd.front() == '/' && cwd.find("//") == std::string_view::npos &&
      cwd.find("/.") == std::string_view::npos && (cwd.size() == 1 || cwd.back() != '/')) {
    return cwd;
  }
  static thread_local std::string storage;
  const cppan::Result<std::string> result = resolveImagePath(path, cwd, home);
  if (!result.has_value()) throw result.error();
  storage = *result;
  return storage;
}
[[nodiscard]] const cppan::Json* readLocalImageFast(std::string_view path, std::string_view cwd,
                                                    const cppan::Json& maxBytes) {
  if (path.empty()) return nullptr;
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> result = readLocalImage(path, cwd, maxBytes);
  if (!result.has_value()) throw result.error();
  storage = *result;
  return is_undefined_marker(storage) ? nullptr : &storage;
}
}  // namespace images
