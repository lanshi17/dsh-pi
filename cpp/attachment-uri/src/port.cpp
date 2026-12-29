// Port of src.shared.text.attachment-uri (ts) as a C++20 module implementation unit; targets C++23.
module;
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
module attachment_uri;
namespace attachment_uri {
namespace {
using cppan::Json;
[[nodiscard]] Json opaque(std::string kind) { return Json::object({{"$opaque", Json::string(std::move(kind))}}); }
[[nodiscard]] std::optional<unsigned char> b64_value(char ch) {
  const std::size_t pos = std::string_view(
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/").find(ch);
  if (pos == std::string_view::npos) return std::nullopt;
  return static_cast<unsigned char>(pos);
}
[[nodiscard]] std::optional<std::vector<unsigned char>> decode_b64(std::string_view s) {
  if (s.empty() || s.size() % 4 != 0) return std::nullopt;
  std::vector<unsigned char> out;
  for (std::size_t i = 0; i < s.size(); i += 4) {
    const char c0 = s[i], c1 = s[i + 1], c2 = s[i + 2], c3 = s[i + 3];
    if (c0 == '=' || c1 == '=') return std::nullopt;
    const auto v0 = b64_value(c0), v1 = b64_value(c1);
    if (!v0 || !v1) return std::nullopt;
    if (c2 == '=') {
      if (c3 != '=' || (v1 && (*v1 & 0x0F) != 0)) return std::nullopt;
      out.push_back(static_cast<unsigned char>((*v0 << 2) | (*v1 >> 4)));
      continue;
    }
    const auto v2 = b64_value(c2);
    if (!v2) return std::nullopt;
    out.push_back(static_cast<unsigned char>((*v0 << 2) | (*v1 >> 4)));
    out.push_back(static_cast<unsigned char>(((*v1 & 0x0F) << 4) | (*v2 >> 2)));
    if (c3 == '=') {
      if ((*v2 & 0x03) != 0) return std::nullopt;
      continue;
    }
    const auto v3 = b64_value(c3);
    if (!v3) return std::nullopt;
    out.push_back(static_cast<unsigned char>(((*v2 & 0x03) << 6) | *v3));
  }
  return out;
}
[[nodiscard]] std::optional<std::uint32_t> next_utf8(std::string_view text, std::size_t& index) {
  if (index >= text.size()) return std::nullopt;
  const unsigned char b0 = static_cast<unsigned char>(text[index]);
  if (b0 < 0x80) { ++index; return b0; }
  std::size_t length = 0;
  std::uint32_t cp = 0, minimum = 0;
  if (b0 >= 0xC2 && b0 <= 0xDF) { length = 2; cp = b0 & 0x1F; minimum = 0x80; }
  else if (b0 >= 0xE0 && b0 <= 0xEF) { length = 3; cp = b0 & 0x0F; minimum = 0x800; }
  else if (b0 >= 0xF0 && b0 <= 0xF4) { length = 4; cp = b0 & 0x07; minimum = 0x10000; }
  else return std::nullopt;
  if (index + length > text.size()) return std::nullopt;
  for (std::size_t i = 1; i < length; ++i) {
    const unsigned char b = static_cast<unsigned char>(text[index + i]);
    if ((b & 0xC0) != 0x80) return std::nullopt;
    cp = (cp << 6) | (b & 0x3F);
  }
  if (cp < minimum || cp > 0x10FFFF || (cp >= 0xD800 && cp <= 0xDFFF)) return std::nullopt;
  index += length;
  return cp;
}
[[nodiscard]] bool valid_utf8(std::string_view text) {
  std::size_t index = 0;
  for (std::size_t cursor = 0; cursor < text.size(); index = cursor) {
    cursor = index;
    if (!next_utf8(text, cursor)) return false;
  }
  return true;
}
[[nodiscard]] std::optional<std::string> percent_decode(std::string_view text) {
  std::string out;
  for (std::size_t i = 0; i < text.size(); ++i) {
    if (text[i] != '%') { out.push_back(text[i]); continue; }
    if (i + 2 >= text.size()) return std::nullopt;
    const auto hex = [](char ch) -> int { return ch >= '0' && ch <= '9' ? ch - '0' : ch >= 'a' && ch <= 'f' ? ch - 'a' + 10 : ch >= 'A' && ch <= 'F' ? ch - 'A' + 10 : -1; };
    const int hi = hex(text[i + 1]), lo = hex(text[i + 2]);
    if (hi < 0 || lo < 0) return std::nullopt;
    out.push_back(static_cast<char>((hi << 4) | lo));
    i += 2;
  }
  if (!valid_utf8(out)) return std::nullopt;
  return out;
}
[[nodiscard]] bool valid_name(std::string_view name) {
  if (name.empty() || name == "." || name == "..") return false;
  std::size_t index = 0;
  while (index < name.size()) {
    std::size_t next = index; const auto cp = next_utf8(name, next);
    if (!cp || *cp == '/' || *cp == '\\' || *cp <= 0x1F || (*cp >= 0x7F && *cp <= 0x9F)) return false;
    index = next;
  }
  return true;
}
[[nodiscard]] std::string ascii_lower(std::string_view text) {
  std::string out(text);
  for (char& ch : out) if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch + 32);
  return out;
}
[[nodiscard]] std::uint16_t be16(const std::vector<unsigned char>& b, std::size_t at) { return static_cast<std::uint16_t>((b[at] << 8) | b[at + 1]); }
[[nodiscard]] std::uint16_t le16(const std::vector<unsigned char>& b, std::size_t at) { return static_cast<std::uint16_t>(b[at] | (b[at + 1] << 8)); }
struct Dims { double width = 0; double height = 0; bool ok = false; };
[[nodiscard]] Dims dimensions(const std::vector<unsigned char>& b, std::string_view media) {
  if (media == "image/png") {
    static constexpr unsigned char sig[] = {0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A};
    if (b.size() < 24) return {};
    for (std::size_t i = 0; i < 8; ++i) if (b[i] != sig[i]) return {};
    const double w = static_cast<double>((b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19]), h = static_cast<double>((b[20] << 24) | (b[21] << 16) | (b[22] << 8) | b[23]);
    return {w, h, w > 0 && h > 0};
  }
  if (media == "image/gif") {
    if (b.size() < 10) return {};
    const std::string_view sig(reinterpret_cast<const char*>(b.data()), 6);
    if (!sig.starts_with("GIF87a") && !sig.starts_with("GIF89a")) return {};
    const double w = le16(b, 6), h = le16(b, 8);
    return {w, h, w > 0 && h > 0};
  }
  if (media == "image/jpeg" || media == "image/jpg") {
    if (b.size() < 4 || b[0] != 0xFF || b[1] != 0xD8) return {};
    std::size_t i = 2;
    while (i + 4 <= b.size()) {
      if (b[i] != 0xFF) { ++i; continue; }
      while (i < b.size() && b[i] == 0xFF) ++i;
      if (i >= b.size()) break;
      const unsigned char marker = b[i++];
      if (marker == 0xD8 || marker == 0xD9 || (marker >= 0xD0 && marker <= 0xD7)) continue;
      if (i + 2 > b.size()) return {};
      const std::uint16_t length = be16(b, i);
      if (length < 2 || i + length > b.size()) return {};
      const bool sof = (marker >= 0xC0 && marker <= 0xC3) || (marker >= 0xC5 && marker <= 0xC7) ||
                       (marker >= 0xC9 && marker <= 0xCB) || (marker >= 0xCD && marker <= 0xCF);
      if (sof && i + 7 <= b.size()) {
        const double h = be16(b, i + 3), w = be16(b, i + 5);
        return {w, h, w > 0 && h > 0};
      }
      i += length;
    }
    return {};
  }
  if (media == "image/webp") {
    if (b.size() < 30 || !std::string_view(reinterpret_cast<const char*>(b.data()), 4).starts_with("RIFF") ||
        !std::string_view(reinterpret_cast<const char*>(b.data()) + 8, 4).starts_with("WEBP")) return {};
    const std::string_view chunk(reinterpret_cast<const char*>(b.data()) + 12, 4);
    if (chunk == "VP8X") {
      const double w = 1.0 + ((b[24] | (b[25] << 8) | (b[26] << 16)) & 0xFFFFFF);
      const double h = 1.0 + ((b[27] | (b[28] << 8) | (b[29] << 16)) & 0xFFFFFF);
      return {w, h, w > 0 && h > 0};
    }
    if (chunk == "VP8 ") {
      const double w = le16(b, 26) & 0x3FFF, h = le16(b, 28) & 0x3FFF;
      return {w, h, w > 0 && h > 0};
    }
  }
  return {};
}
[[nodiscard]] Json raster_result(std::string_view data, std::string_view media) {
  const auto bytes = decode_b64(data);
  if (!bytes) return opaque("undefined");
  const Dims dims = dimensions(*bytes, media); if (!dims.ok) return opaque("undefined");
  return Json::object({{"kind", Json::string("image")}, {"data", Json::string(std::string(data))},
      {"mediaType", Json::string(std::string(media))}, {"width", Json::real(dims.width)}, {"height", Json::real(dims.height)}});
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> decodeBase64(std::string_view encoded, double limit) {
  const auto bytes = decode_b64(encoded);
  if (!bytes || static_cast<double>(bytes->size()) > limit) return opaque("undefined");
  return opaque("Buffer");
}
[[nodiscard]] cppan::Result<cppan::Json> rasterPayload(std::string_view data, std::string_view mediaType) { return raster_result(data, mediaType); }
[[nodiscard]] cppan::Result<cppan::Json> decodeAttachmentUri(std::string_view uri) {
  const std::size_t comma = uri.find(',');
  if (comma == std::string_view::npos) return opaque("undefined");
  const std::string_view header = uri.substr(0, comma);
  std::string data;
  for (const char ch : uri.substr(comma + 1)) {
    if (ch != ' ' && ch != '\t' && ch != '\n' && ch != '\r' && ch != '\v' && ch != '\f') data.push_back(ch);
  }
  const auto bytes = decode_b64(data);
  if (!bytes) return opaque("undefined");
  const std::string header_lower = ascii_lower(header);
  if (header_lower.starts_with("data:image/") && header_lower.ends_with(";base64")) {
    const std::string_view middle(header_lower.substr(11, header_lower.size() - 18));
    if (middle.empty() || middle.find_first_not_of("abcdefghijklmnopqrstuvwxyz") != std::string_view::npos) return opaque("undefined");
    return raster_result(data, "image/" + std::string(middle));
  }
  std::string_view rest = header;
  if (!rest.starts_with("data:application/x-dsh-")) return opaque("undefined");
  rest.remove_prefix(23);
  const std::string_view kind = rest.starts_with("file") ? "file" : rest.starts_with("code") ? "code" : "";
  if (kind.empty()) return opaque("undefined");
  rest.remove_prefix(4);
  if (!rest.starts_with(";name=")) return opaque("undefined");
  rest.remove_prefix(6);
  if (!rest.ends_with(";base64")) return opaque("undefined");
  const std::string_view name_encoded = rest.substr(0, rest.size() - 7);
  if (name_encoded.empty() || name_encoded.find(';') != std::string_view::npos) return opaque("undefined");
  const auto name = percent_decode(name_encoded);
  if (!name || !valid_name(*name)) return opaque("undefined");
  if (kind == "file") {
    return Json::object({{"kind", Json::string("file")}, {"name", Json::string(*name)},
                         {"data", Json::string(std::move(data))}});
  }
  const std::string text(reinterpret_cast<const char*>(bytes->data()), bytes->size());
  if (!valid_utf8(text)) return opaque("undefined");
  return Json::object({{"kind", Json::string("code")}, {"name", Json::string(*name)}, {"text", Json::string(text)}});
}
[[nodiscard]] const cppan::Json* decodeBase64Fast(std::string_view encoded, double limit) { if (encoded.empty()) return nullptr; static thread_local cppan::Json storage; const cppan::Result<cppan::Json> built = decodeBase64(encoded, limit); if (!built.has_value()) throw built.error(); storage = *built; return &storage; }
[[nodiscard]] const cppan::Json* rasterPayloadFast(std::string_view data, std::string_view mediaType) { if (data.empty()) return nullptr; static thread_local cppan::Json storage; const cppan::Result<cppan::Json> built = rasterPayload(data, mediaType); if (!built.has_value()) throw built.error(); storage = *built; return &storage; }
[[nodiscard]] const cppan::Json* decodeAttachmentUriFast(std::string_view uri) { if (uri.empty()) return nullptr; static thread_local cppan::Json storage; const cppan::Result<cppan::Json> built = decodeAttachmentUri(uri); if (!built.has_value()) throw built.error(); storage = *built; return &storage; }
}  // namespace attachment_uri
