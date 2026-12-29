// Port of src.terminal.chat.composer.attachment-editor (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cctype>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <unistd.h>
#include <filesystem>
#include <fstream>
#include <optional>
#include <string>
#include <string_view>
#include <system_error>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module attachment_editor;
namespace attachment_editor {
namespace {
using cppan::Json;
constexpr std::size_t MAX_PASTED_IMAGE_BYTES = 8U * 1024U * 1024U;
[[nodiscard]] std::string trim_ascii(std::string_view text) {
  std::size_t start = 0, end = text.size();
  while (start < end && std::isspace(static_cast<unsigned char>(text[start]))) ++start;
  while (end > start && std::isspace(static_cast<unsigned char>(text[end - 1]))) --end;
  return std::string(text.substr(start, end - start));
}
[[nodiscard]] std::string home_directory() {
  const char* home = std::getenv("HOME");
  if (home != nullptr) {
    const std::string trimmed = trim_ascii(home);
    if (!trimmed.empty()) return trimmed;
  }
  const char* profile = std::getenv("USERPROFILE");
  if (profile != nullptr) {
    const std::string trimmed = trim_ascii(profile);
    if (!trimmed.empty()) return trimmed;
  }
  return "/";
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
[[nodiscard]] const std::string& process_cwd() {
  static const std::string value = []() {
    char buffer[4096];
    if (::getcwd(buffer, sizeof(buffer)) != nullptr) return std::string(buffer);
    return std::string("/");
  }();
  return value;
}
[[nodiscard]] std::string resolve_path(std::string_view path, std::string_view cwd) {
  std::string expanded;
  if (path.size() >= 2 && path[0] == '~' && path[1] == '/') {
    expanded = normalize_posix(home_directory() + "/" + std::string(path.substr(2)));
  } else {
    expanded = std::string(path);
  }
  if (!expanded.empty() && expanded.front() == '/') return expanded;
  std::string base = cwd.empty() ? process_cwd() : std::string(cwd);
  if (base.empty() || base.front() != '/') base = normalize_posix(process_cwd() + "/" + base);
  return normalize_posix(base + "/" + expanded);
}
[[nodiscard]] std::string extension_of(const std::string& resolved) {
  const std::size_t dot = resolved.rfind('.');
  std::string ext;
  if (dot != std::string::npos) {
    ext = resolved.substr(dot);
  } else if (!resolved.empty()) {
    const unsigned char last = static_cast<unsigned char>(resolved.back());
    if ((last & 0xC0) == 0x80) {
      std::size_t start = resolved.size() - 1;
      while (start > 0 && (static_cast<unsigned char>(resolved[start]) & 0xC0) == 0x80) --start;
      ext = resolved.substr(start);
    } else {
      ext.push_back(resolved.back());
    }
  }
  for (char& ch : ext) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
  return ext;
}
[[nodiscard]] std::string base64_encode(const std::vector<unsigned char>& bytes) {
  static const char* table = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::string out;
  out.reserve(((bytes.size() + 2) / 3) * 4);
  for (std::size_t i = 0; i < bytes.size(); i += 3) {
    const std::uint32_t b0 = bytes[i];
    const std::uint32_t b1 = i + 1 < bytes.size() ? bytes[i + 1] : 0U;
    const std::uint32_t b2 = i + 2 < bytes.size() ? bytes[i + 2] : 0U;
    const std::uint32_t triple = (b0 << 16) | (b1 << 8) | b2;
    out.push_back(table[(triple >> 18) & 0x3F]);
    out.push_back(table[(triple >> 12) & 0x3F]);
    out.push_back(i + 1 < bytes.size() ? table[(triple >> 6) & 0x3F] : '=');
    out.push_back(i + 2 < bytes.size() ? table[triple & 0x3F] : '=');
  }
  return out;
}
[[nodiscard]] double read_be16(const std::vector<unsigned char>& b, std::size_t off) {
  return static_cast<double>((static_cast<std::uint32_t>(b[off]) << 8) | b[off + 1]);
}
[[nodiscard]] double read_be32(const std::vector<unsigned char>& b, std::size_t off) {
  return static_cast<double>((static_cast<std::uint32_t>(b[off]) << 24) | (static_cast<std::uint32_t>(b[off + 1]) << 16) |
                             (static_cast<std::uint32_t>(b[off + 2]) << 8) | b[off + 3]);
}
[[nodiscard]] double read_le16(const std::vector<unsigned char>& b, std::size_t off) {
  return static_cast<double>(static_cast<std::uint32_t>(b[off]) | (static_cast<std::uint32_t>(b[off + 1]) << 8));
}
[[nodiscard]] std::uint32_t read_le32(const std::vector<unsigned char>& b, std::size_t off) {
  return static_cast<std::uint32_t>(b[off]) | (static_cast<std::uint32_t>(b[off + 1]) << 8) |
         (static_cast<std::uint32_t>(b[off + 2]) << 16) | (static_cast<std::uint32_t>(b[off + 3]) << 24);
}
[[nodiscard]] bool ascii_at(const std::vector<unsigned char>& b, std::size_t off, std::string_view text) {
  if (off + text.size() > b.size()) return false;
  for (std::size_t i = 0; i < text.size(); ++i) {
    if (b[off + i] != static_cast<unsigned char>(text[i])) return false;
  }
  return true;
}
struct Dimensions {
  double width = 0.0;
  double height = 0.0;
};
[[nodiscard]] std::optional<Dimensions> image_dimensions(const std::vector<unsigned char>& bytes, std::string_view mime) {
  if (mime == "image/png") {
    if (bytes.size() < 24 || read_be32(bytes, 0) != 2303741511.0 || !ascii_at(bytes, 12, "IHDR")) return std::nullopt;
    return Dimensions{read_be32(bytes, 16), read_be32(bytes, 20)};
  }
  if (mime == "image/gif") {
    if (bytes.size() < 10 || !ascii_at(bytes, 0, "GIF")) return std::nullopt;
    return Dimensions{read_le16(bytes, 6), read_le16(bytes, 8)};
  }
  if (mime == "image/jpeg") {
    if (bytes.size() < 4 || bytes[0] != 0xff || bytes[1] != 0xd8) return std::nullopt;
    std::size_t offset = 2;
    while (offset + 8 < bytes.size()) {
      if (bytes[offset] != 0xff) { ++offset; continue; }
      const unsigned marker = bytes[offset + 1];
      if (marker == 0xd8 || marker == 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
      const double size = read_be16(bytes, offset + 2);
      if (size < 2.0) return std::nullopt;
      if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) {
        if (offset + 9 > bytes.size()) return std::nullopt;
        return Dimensions{read_be16(bytes, offset + 7), read_be16(bytes, offset + 5)};
      }
      offset += 2 + static_cast<std::size_t>(size);
    }
    return std::nullopt;
  }
  if (mime == "image/webp") {
    if (bytes.size() < 30 || !ascii_at(bytes, 0, "RIFF") || !ascii_at(bytes, 8, "WEBP")) return std::nullopt;
    if (ascii_at(bytes, 12, "VP8 ")) {
      const std::uint32_t w = static_cast<std::uint32_t>(read_le16(bytes, 26)) & 0x3fffU;
      const std::uint32_t h = static_cast<std::uint32_t>(read_le16(bytes, 28)) & 0x3fffU;
      return Dimensions{static_cast<double>(w), static_cast<double>(h)};
    }
    if (ascii_at(bytes, 12, "VP8L")) {
      const std::uint32_t bits = read_le32(bytes, 21);
      return Dimensions{static_cast<double>((bits & 0x3fffU) + 1U), static_cast<double>(((bits >> 14) & 0x3fffU) + 1U)};
    }
    if (ascii_at(bytes, 12, "VP8X")) {
      const std::uint32_t w = static_cast<std::uint32_t>(bytes[24]) | (static_cast<std::uint32_t>(bytes[25]) << 8) |
                              (static_cast<std::uint32_t>(bytes[26]) << 16);
      const std::uint32_t h = static_cast<std::uint32_t>(bytes[27]) | (static_cast<std::uint32_t>(bytes[28]) << 8) |
                              (static_cast<std::uint32_t>(bytes[29]) << 16);
      return Dimensions{static_cast<double>(w + 1U), static_cast<double>(h + 1U)};
    }
    return std::nullopt;
  }
  return std::nullopt;
}
[[nodiscard]] Json error_result(const char* reason) {
  Json::Object out;
  out.emplace_back("kind", Json::string("error"));
  out.emplace_back("reason", Json::string(reason));
  return Json::object(std::move(out));
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> readPastedImageFile(std::string_view path, std::string_view cwd) {
  const std::string resolved = resolve_path(path, cwd);
  const std::string extension = extension_of(resolved);
  const char* media_type = nullptr;
  if (extension == ".png") media_type = "image/png";
  else if (extension == ".jpg" || extension == ".jpeg") media_type = "image/jpeg";
  else if (extension == ".webp") media_type = "image/webp";
  else if (extension == ".gif") media_type = "image/gif";
  if (media_type == nullptr) return error_result("unsupported");
  std::error_code ec;
  const std::filesystem::file_status status = std::filesystem::status(resolved, ec);
  if (ec || !std::filesystem::exists(status)) return error_result("missing");
  if (!std::filesystem::is_regular_file(status)) return error_result("unreadable");
  const std::uintmax_t size = std::filesystem::file_size(resolved, ec);
  if (ec || size == 0 || size > MAX_PASTED_IMAGE_BYTES) return error_result("unreadable");
  std::ifstream input(resolved, std::ios::binary);
  if (!input) return error_result("missing");
  std::vector<unsigned char> bytes(static_cast<std::size_t>(size));
  input.read(reinterpret_cast<char*>(bytes.data()), static_cast<std::streamsize>(bytes.size()));
  if (!input) return error_result("missing");
  if (bytes.empty() || bytes.size() > MAX_PASTED_IMAGE_BYTES) return error_result("unreadable");
  const std::string data = base64_encode(bytes);
  const auto dims = image_dimensions(bytes, media_type);
  if (!dims.has_value() || dims->width == 0.0 || dims->height == 0.0) return error_result("unreadable");
  Json::Object out;
  out.emplace_back("kind", Json::string("image"));
  out.emplace_back("data", Json::string(data));
  out.emplace_back("mediaType", Json::string(media_type));
  out.emplace_back("width", Json::real(dims->width));
  out.emplace_back("height", Json::real(dims->height));
  return Json::object(std::move(out));
}
[[nodiscard]] const cppan::Json* readPastedImageFileFast(std::string_view path, std::string_view cwd) {
  if (path.empty() && cwd.empty()) {
    static const cppan::Json error_value = error_result("unsupported");
    static const bool unsupported = []() {
      const std::string ext = extension_of(resolve_path("", ""));
      return ext != ".png" && ext != ".jpg" && ext != ".jpeg" && ext != ".webp" && ext != ".gif";
    }();
    if (unsupported) return &error_value;
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> result = readPastedImageFile(path, cwd);
  if (!result.has_value()) throw result.error();
  storage = *result;
  return &storage;
}
}  // namespace attachment_editor
