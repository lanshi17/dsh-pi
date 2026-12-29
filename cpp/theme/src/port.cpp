// Port of src.terminal.core.theme (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <charconv>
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
module theme;
namespace theme {
namespace {
using cppan::Json;
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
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
[[nodiscard]] std::string js_number(double value) {
  if (std::isnan(value)) return "NaN";
  if (std::isinf(value)) return value > 0 ? "Infinity" : "-Infinity";
  if (value == 0.0) return "0";
  char buffer[64];
  const auto result = std::to_chars(buffer, buffer + sizeof(buffer), value);
  if (result.ec == std::errc()) return std::string(buffer, result.ptr);
  return "NaN";
}
[[nodiscard]] std::string js_value_string(const Json& value) {
  if (value.is_null()) return "null";
  if (value.is_string()) return value.as_string();
  if (value.is_bool()) return value.as_bool() ? "true" : "false";
  if (value.is_integer()) return std::to_string(value.as_int());
  if (value.is_number()) return js_number(value.as_number());
  return "[object Object]";
}
struct Rgb {
  int r;
  int g;
  int b;
};
[[nodiscard]] int hex_digit(char ch) {
  if (ch >= '0' && ch <= '9') return ch - '0';
  if (ch >= 'a' && ch <= 'f') return ch - 'a' + 10;
  if (ch >= 'A' && ch <= 'F') return ch - 'A' + 10;
  return 0;
}
[[nodiscard]] Rgb parse_rgb(std::string_view hex) {
  int value = 0;
  for (std::size_t i = 1; i < hex.size() && i < 7; ++i) value = (value << 4) | hex_digit(hex[i]);
  return Rgb{(value >> 16) & 0xFF, (value >> 8) & 0xFF, value & 0xFF};
}
[[nodiscard]] std::string truecolor_open(std::string_view hex) {
  const Rgb rgb = parse_rgb(hex);
  return "38;2;" + std::to_string(rgb.r) + ";" + std::to_string(rgb.g) + ";" + std::to_string(rgb.b);
}
[[nodiscard]] Json role_spec(std::string open, std::string close, std::string purpose) {
  Json::Object out;
  out.emplace_back("open", Json::string(std::move(open)));
  out.emplace_back("close", Json::string(std::move(close)));
  out.emplace_back("purpose", Json::string(std::move(purpose)));
  return Json::object(std::move(out));
}
[[nodiscard]] Json fg_spec(const char* flavor, const Json& scheme, const char* hex) {
  return role_spec(truecolor_open(hex), "39", std::string(flavor) + " " + js_value_string(scheme) + " " + hex);
}
[[nodiscard]] Json named_colors(const char* flavor, bool light, const Json& scheme, const char* accent, const char* code,
                                const char* success, const char* warning, const char* error) {
  (void)light;
  Json::Object colors;
  colors.emplace_back("text", role_spec("", "", "Body text, the terminal default foreground"));
  colors.emplace_back("dim", role_spec("2;39", "22;39", "The one recessed tone: tool bodies, chrome, footers"));
  colors.emplace_back("accent", fg_spec(flavor, scheme, accent));
  colors.emplace_back("brand", role_spec("34", "39", "DeepSeek brand art when truecolor is unavailable"));
  colors.emplace_back("code", fg_spec(flavor, scheme, code));
  colors.emplace_back("success", fg_spec(flavor, scheme, success));
  colors.emplace_back("warning", fg_spec(flavor, scheme, warning));
  colors.emplace_back("error", fg_spec(flavor, scheme, error));
  return Json::object(std::move(colors));
}
[[nodiscard]] Json color_specs(const Json& scheme, const Json& flavor) {
  const bool is_light = scheme.is_string() && scheme.as_string() == "light";
  const std::string flavor_text = flavor.is_string() ? flavor.as_string() : "";
  if (flavor_text == "nord") {
    if (is_light) return named_colors("nord", true, scheme, "#5e81ac", "#4c6a92", "#4f7a4f", "#8a6d1f", "#a34a4f");
    return named_colors("nord", false, scheme, "#88c0d0", "#81a1c1", "#a3be8c", "#ebcb8b", "#bf616a");
  }
  if (flavor_text == "solarized") {
    if (is_light) return named_colors("solarized", true, scheme, "#b58900", "#1f6fb2", "#6f8f00", "#b3500f", "#c22d2a");
    return named_colors("solarized", false, scheme, "#b58900", "#268bd2", "#859900", "#cb4b16", "#dc322f");
  }
  if (flavor_text == "gruvbox") {
    if (is_light) return named_colors("gruvbox", true, scheme, "#b57614", "#076678", "#79740e", "#b57614", "#9d0006");
    return named_colors("gruvbox", false, scheme, "#d79921", "#83a598", "#b8bb26", "#fabd2f", "#fb4934");
  }
  if (flavor_text == "violet") {
    if (is_light) return named_colors("violet", true, scheme, "#4f7070", "#466a91", "#4e744e", "#86631f", "#aa5555");
    return named_colors("violet", false, scheme, "#a798d7", "#69add0", "#68b78d", "#cd9a22", "#ea7f81");
  }
  Json::Object colors;
  colors.emplace_back("text", role_spec("", "", "Body text, the terminal default foreground"));
  colors.emplace_back("dim", role_spec("2;39", "22;39", "The one recessed tone: tool bodies, chrome, footers"));
  colors.emplace_back("accent", role_spec("95", "39", "The one emphasis color: role headers, prompt, borders"));
  colors.emplace_back("brand", role_spec("34", "39", "DeepSeek brand art when truecolor is unavailable"));
  colors.emplace_back("code", is_light
    ? role_spec("34", "39", "Inline code and code blocks in prose")
    : role_spec("36", "39", "Inline code and code blocks in prose"));
  colors.emplace_back("success", role_spec("32", "39", "Succeeded calls, and a diff's added lines"));
  colors.emplace_back("warning", role_spec("33", "39", "Pending calls and warnings"));
  colors.emplace_back("error", role_spec("31", "39", "Failures, signals, and a diff's removed lines"));
  return Json::object(std::move(colors));
}
[[nodiscard]] int round_channel(double value) { return static_cast<int>(std::floor(value + 0.5)); }
[[nodiscard]] Json palette_spec_json(const Json& scheme, const Json& flavor) {
  Json::Object attributes;
  attributes.emplace_back("bold", role_spec("1", "22", "Emphasis; composes with any color"));
  attributes.emplace_back("italic", role_spec("3", "23", "Reasoning text"));
  attributes.emplace_back("underline", role_spec("4", "24", "Role-header banding"));
  attributes.emplace_back("strike", role_spec("9", "29", "Struck-through Markdown"));
  attributes.emplace_back("selected", role_spec("7", "27", "Reverse video for the active selection"));
  Json::Object out;
  out.emplace_back("colors", color_specs(scheme, flavor));
  out.emplace_back("attributes", Json::object(std::move(attributes)));
  return Json::object(std::move(out));
}
}  // namespace
[[nodiscard]] std::string_view normalizePaletteFlavorFast(std::string_view value) {
  if (value == "violet" || value == "ansi" || value == "nord" || value == "solarized" || value == "gruvbox") {
    return value;
  }
  return {};
}
[[nodiscard]] const cppan::Json* paletteSpecFast(const cppan::Json& scheme, const cppan::Json& flavor) {
  if (scheme.is_null() && flavor.is_null()) {
    static const cppan::Json default_spec = palette_spec_json(scheme, flavor);
    return &default_spec;
  }
  static thread_local cppan::Json storage;
  storage = palette_spec_json(scheme, flavor);
  return &storage;
}
[[nodiscard]] std::string_view brandTextFast(std::string_view text) {
  if (text.empty()) return "\x1b[38;2;77;107;254m\x1b[39m";
  static thread_local std::string storage;
  storage = "\x1b[38;2;77;107;254m" + std::string(text) + "\x1b[39m";
  return storage;
}
[[nodiscard]] std::string_view gradientTextFast(std::string_view text) {
  if (text.empty()) return "\x1b[39m";
  static thread_local std::string storage;
  std::vector<std::string_view> glyphs;
  std::size_t index = 0;
  while (index < text.size()) {
    const std::size_t begin = index;
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) next = begin + 1;
    glyphs.push_back(text.substr(begin, next - begin));
    index = next;
  }
  const double last = std::max(1.0, static_cast<double>(glyphs.size()) - 1.0);
  static constexpr double stops[3][3] = {
    {77, 107, 254},
    {57, 130, 255},
    {36, 152, 255},
  };
  storage.clear();
  for (std::size_t i = 0; i < glyphs.size(); ++i) {
    const double t = static_cast<double>(i) / last;
    const double clamped = std::min(std::max(t, 0.0), 1.0);
    const double span = clamped * 2.0;
    const int pair_index = std::min(static_cast<int>(std::floor(span)), 1);
    const double local = span - static_cast<double>(pair_index);
    const int r = round_channel(stops[pair_index][0] + (stops[pair_index + 1][0] - stops[pair_index][0]) * local);
    const int g = round_channel(stops[pair_index][1] + (stops[pair_index + 1][1] - stops[pair_index][1]) * local);
    const int b = round_channel(stops[pair_index][2] + (stops[pair_index + 1][2] - stops[pair_index][2]) * local);
    storage += "\x1b[38;2;" + std::to_string(r) + ";" + std::to_string(g) + ";" + std::to_string(b) + "m";
    storage.append(glyphs[i]);
  }
  storage += "\x1b[39m";
  return storage;
}
[[nodiscard]] cppan::Result<cppan::Json> normalizePaletteFlavor(std::string_view value) {
  const std::string_view normalized = normalizePaletteFlavorFast(value);
  if (normalized.empty()) return opaque_undefined();
  return Json::string(std::string(normalized));
}
[[nodiscard]] cppan::Result<cppan::Json> paletteSpec(const cppan::Json& scheme, const cppan::Json& flavor) {
  return *paletteSpecFast(scheme, flavor);
}
[[nodiscard]] cppan::Result<std::string> brandText(std::string_view text) {
  return std::string(brandTextFast(text));
}
[[nodiscard]] cppan::Result<std::string> gradientText(std::string_view text) {
  return std::string(gradientTextFast(text));
}
}  // namespace theme
