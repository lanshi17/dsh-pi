// Port of src.terminal.omp.primitives (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module primitives;
namespace primitives {
namespace {
using cppan::Json;
[[nodiscard]] Json opaque_null() { return Json::null(); }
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
[[nodiscard]] bool has_ascii(const std::vector<unsigned char>& b, std::size_t off, std::string_view text) {
  if (off + text.size() > b.size()) return false;
  for (std::size_t i = 0; i < text.size(); ++i) {
    if (b[off + i] != static_cast<unsigned char>(text[i])) return false;
  }
  return true;
}
[[nodiscard]] std::vector<unsigned char> decode_base64(std::string_view input) {
  std::vector<unsigned char> out;
  int buffer = 0, bits = 0;
  for (char ch : input) {
    int value = -1;
    if (ch >= 'A' && ch <= 'Z') value = ch - 'A';
    else if (ch >= 'a' && ch <= 'z') value = ch - 'a' + 26;
    else if (ch >= '0' && ch <= '9') value = ch - '0' + 52;
    else if (ch == '+') value = 62;
    else if (ch == '/') value = 63;
    else if (ch == '=') break;
    else continue;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push_back(static_cast<unsigned char>((buffer >> bits) & 0xFF));
    }
  }
  return out;
}
[[nodiscard]] Json dims(double width, double height) {
  Json::Object out;
  out.emplace_back("widthPx", Json::real(width));
  out.emplace_back("heightPx", Json::real(height));
  return Json::object(std::move(out));
}
[[nodiscard]] Json decode_dimensions(const std::vector<unsigned char>& bytes, std::string_view mime) {
  if (mime == "image/png") {
    if (bytes.size() < 24 || read_be32(bytes, 0) != 2303741511.0 || !has_ascii(bytes, 12, "IHDR")) return opaque_null();
    return dims(read_be32(bytes, 16), read_be32(bytes, 20));
  }
  if (mime == "image/gif") {
    if (bytes.size() < 10 || !has_ascii(bytes, 0, "GIF")) return opaque_null();
    return dims(read_le16(bytes, 6), read_le16(bytes, 8));
  }
  if (mime == "image/jpeg") {
    if (bytes.size() < 4 || bytes[0] != 0xff || bytes[1] != 0xd8) return opaque_null();
    std::size_t offset = 2;
    while (offset + 8 < bytes.size()) {
      if (bytes[offset] != 0xff) { ++offset; continue; }
      const unsigned marker = bytes[offset + 1];
      if (marker == 0xd8 || marker == 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
      const double size = read_be16(bytes, offset + 2);
      if (size < 2.0) return opaque_null();
      if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) {
        if (offset + 9 > bytes.size()) return opaque_null();
        return dims(read_be16(bytes, offset + 7), read_be16(bytes, offset + 5));
      }
      offset += 2 + static_cast<std::size_t>(size);
    }
    return opaque_null();
  }
  if (mime == "image/webp") {
    if (bytes.size() < 30 || !has_ascii(bytes, 0, "RIFF") || !has_ascii(bytes, 8, "WEBP")) return opaque_null();
    const bool vp8 = has_ascii(bytes, 12, "VP8 ");
    const bool vp8l = has_ascii(bytes, 12, "VP8L");
    const bool vp8x = has_ascii(bytes, 12, "VP8X");
    if (vp8) {
      const std::uint32_t w = static_cast<std::uint32_t>(read_le16(bytes, 26)) & 0x3fffU;
      const std::uint32_t h = static_cast<std::uint32_t>(read_le16(bytes, 28)) & 0x3fffU;
      return dims(static_cast<double>(w), static_cast<double>(h));
    }
    if (vp8l) {
      const std::uint32_t bits = read_le32(bytes, 21);
      return dims(static_cast<double>((bits & 0x3fffU) + 1U), static_cast<double>(((bits >> 14) & 0x3fffU) + 1U));
    }
    if (vp8x) {
      const std::uint32_t w = static_cast<std::uint32_t>(bytes[24]) | (static_cast<std::uint32_t>(bytes[25]) << 8) |
                              (static_cast<std::uint32_t>(bytes[26]) << 16);
      const std::uint32_t h = static_cast<std::uint32_t>(bytes[27]) | (static_cast<std::uint32_t>(bytes[28]) << 8) |
                              (static_cast<std::uint32_t>(bytes[29]) << 16);
      return dims(static_cast<double>(w + 1U), static_cast<double>(h + 1U));
    }
    return opaque_null();
  }
  return opaque_null();
}
enum class Button { Left, Middle, Right, None, WheelUp, WheelDown, WheelLeft, WheelRight };
struct MouseEvent {
  double row = 0.0, col = 0.0;
  Button button = Button::None;
  std::string action;
  bool shift = false, alt = false, ctrl = false;
};
[[nodiscard]] MouseEvent decode_button(int code, double row, double col, bool released) {
  MouseEvent event;
  event.row = row;
  event.col = col;
  event.shift = (code & 4) != 0;
  event.alt = (code & 8) != 0;
  event.ctrl = (code & 16) != 0;
  const bool motion = (code & 32) != 0;
  const int low = code & 3;
  if ((code & 64) != 0) {
    event.button = static_cast<Button>(static_cast<int>(Button::WheelUp) + low);
    event.action = "press";
    return event;
  }
  event.button = static_cast<Button>(low);
  if (motion) {
    event.action = event.button == Button::None ? "move" : "drag";
    return event;
  }
  if (released || event.button == Button::None) {
    if (!released) event.button = Button::None;
    event.action = "release";
    return event;
  }
  event.action = "press";
  return event;
}
[[nodiscard]] std::optional<MouseEvent> decode_mouse(std::string_view seq) {
  const std::string_view esc = "\x1b[<";
  if (seq.size() >= esc.size() && seq.substr(0, esc.size()) == esc && (seq.back() == 'M' || seq.back() == 'm')) {
    std::size_t pos = esc.size();
    const std::size_t end = seq.size() - 1;
    double nums[3] = {0.0, 0.0, 0.0};
    for (int i = 0; i < 3; ++i) {
      const std::size_t begin = pos;
      double value = 0.0;
      while (pos < end && seq[pos] >= '0' && seq[pos] <= '9') {
        value = value * 10.0 + static_cast<double>(seq[pos] - '0');
        ++pos;
      }
      if (pos == begin) return std::nullopt;
      nums[i] = value;
      if (i < 2) {
        if (pos >= end || seq[pos] != ';') return std::nullopt;
        ++pos;
      }
    }
    if (pos != end) return std::nullopt;
    const double code = nums[0], x = nums[1], y = nums[2];
    if (x < 1.0 || y < 1.0) return std::nullopt;
    const auto code32 = static_cast<std::int32_t>(static_cast<std::uint32_t>(static_cast<std::int64_t>(code)));
    return decode_button(code32, y - 1.0, x - 1.0, seq.back() == 'm');
  }
  if (seq.size() >= 3 && seq.substr(0, 3) == "\x1b[M") {
    std::vector<char32_t> units;
    std::size_t index = 0;
    while (index < seq.size()) {
      const unsigned char first = static_cast<unsigned char>(seq[index]);
      char32_t cp = first;
      std::size_t length = 1;
      if ((first & 0xE0) == 0xC0 && index + 1 < seq.size()) { cp = first & 0x1F; length = 2; }
      else if ((first & 0xF0) == 0xE0 && index + 2 < seq.size()) { cp = first & 0x0F; length = 3; }
      else if ((first & 0xF8) == 0xF0 && index + 3 < seq.size()) { cp = first & 0x07; length = 4; }
      for (std::size_t k = 1; k < length; ++k) cp = (cp << 6) | (static_cast<unsigned char>(seq[index + k]) & 0x3F);
      units.push_back(cp);
      index += length;
    }
    if (units.size() != 6 || units[0] != 0x1b || units[1] != '[' || units[2] != 'M') return std::nullopt;
    const int code = static_cast<int>(units[3]) - 32;
    const int x = static_cast<int>(units[4]) - 32;
    const int y = static_cast<int>(units[5]) - 32;
    if (code < 0 || x < 1 || y < 1) return std::nullopt;
    return decode_button(code, static_cast<double>(y - 1), static_cast<double>(x - 1),
                         (code & 3) == 3 && (code & 96) == 0);
  }
  return std::nullopt;
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> padding(double count) {
  if (!(count > 0.0)) return std::string();
  const double truncated = std::trunc(count);
  if (!(truncated > 0.0)) return std::string();
  return std::string(static_cast<std::size_t>(truncated), ' ');
}
[[nodiscard]] cppan::Result<std::string> sanitizeLine(std::string_view text) {
  std::string out;
  out.reserve(text.size());
  std::size_t i = 0;
  while (i < text.size()) {
    const char ch = text[i];
    if (ch == '\t') {
      out += "   ";
      ++i;
    } else if (ch == '\r' || ch == '\n') {
      out.push_back(' ');
      while (i < text.size() && (text[i] == '\r' || text[i] == '\n')) ++i;
    } else {
      out.push_back(ch);
      ++i;
    }
  }
  return out;
}
[[nodiscard]] cppan::Result<cppan::Json> parseSgrMouse(std::string_view data) {
  const auto event = decode_mouse(data);
  if (!event.has_value()) return opaque_null();
  const bool release = event->action == "release" || data.back() == 'm';
  int button = 0;
  switch (event->button) {
    case Button::Left: button = 0; break;
    case Button::Middle: button = 1; break;
    case Button::Right: button = 2; break;
    case Button::None: button = 3; break;
    case Button::WheelUp: button = 64; break;
    case Button::WheelDown: button = 65; break;
    case Button::WheelLeft: button = 66; break;
    case Button::WheelRight: button = 67; break;
  }
  if (button < 64) {
    if (event->shift) button |= 4;
    if (event->alt) button |= 8;
    if (event->ctrl) button |= 16;
    if (event->action == "drag" || event->action == "move") button |= 32;
  }
  const bool has_wheel = (button & 64) != 0 && (button & 2) == 0;
  const double wheel = (button & 1) != 0 ? 1.0 : -1.0;
  const bool wheel_null = !has_wheel;
  const bool motion = (button & 32) != 0 && wheel_null;
  const bool left_click = !release && wheel_null && !motion && (button & 3) == 0;
  Json::Object out;
  out.emplace_back("button", Json::real(static_cast<double>(button)));
  out.emplace_back("col", Json::real(event->col));
  out.emplace_back("row", Json::real(event->row));
  out.emplace_back("release", Json::boolean(release));
  out.emplace_back("wheel", wheel_null ? opaque_null() : Json::real(wheel));
  out.emplace_back("motion", Json::boolean(motion));
  out.emplace_back("leftClick", Json::boolean(left_click));
  return Json::object(std::move(out));
}
[[nodiscard]] cppan::Result<cppan::Json> getImageDimensions(std::string_view base64Data, std::string_view mimeType) {
  return decode_dimensions(decode_base64(base64Data), mimeType);
}
}  // namespace primitives
