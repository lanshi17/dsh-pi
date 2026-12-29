// Port of src.terminal.omp.editor (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <limits>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module editor;
namespace editor {
namespace {
using cppan::Json;
struct KeyEvent {
  std::string id;
  std::string raw;
  std::string kind = "press";
  std::optional<std::string> text;
};
constexpr int SHIFT = 1, ALT = 2, CTRL = 4, SUPER = 8, HYPER = 16, META = 32, LOCKS = 64 | 128;
[[nodiscard]] std::size_t utf16_len(std::string_view text) {
  std::size_t count = 0, index = 0;
  while (index < text.size()) {
    const unsigned char first = static_cast<unsigned char>(text[index]);
    const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2 : (first & 0xF0) == 0xE0 ? 3
                            : (first & 0xF8) == 0xF0 ? 4 : 0;
    if (length == 0 || index + length > text.size()) { ++index; ++count; continue; }
    count += length == 4 ? 2 : 1;
    index += length;
  }
  return count;
}
[[nodiscard]] std::uint32_t first_cp(std::string_view text) {
  if (text.empty()) return 0;
  const unsigned char first = static_cast<unsigned char>(text[0]);
  const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2 : (first & 0xF0) == 0xE0 ? 3
                          : (first & 0xF8) == 0xF0 && text.size() >= 4 ? 4 : 0;
  if (length == 0 || length > text.size()) return first;
  std::uint32_t cp = length == 1 ? first : static_cast<std::uint32_t>(first & (length == 2 ? 0x1F : length == 3 ? 0x0F : 0x07));
  for (std::size_t i = 1; i < length; ++i) cp = (cp << 6) | (static_cast<unsigned char>(text[i]) & 0x3F);
  return cp;
}
[[nodiscard]] std::string cp_utf8(std::uint32_t cp) {
  if (cp < 0x80) return std::string(1, static_cast<char>(cp));
  if (cp < 0x800) {
    return std::string{static_cast<char>(0xC0 | (cp >> 6)), static_cast<char>(0x80 | (cp & 0x3F))};
  }
  if (cp < 0x10000) {
    return std::string{static_cast<char>(0xE0 | (cp >> 12)), static_cast<char>(0x80 | ((cp >> 6) & 0x3F)),
                       static_cast<char>(0x80 | (cp & 0x3F))};
  }
  return std::string{static_cast<char>(0xF0 | (cp >> 18)), static_cast<char>(0x80 | ((cp >> 12) & 0x3F)),
                     static_cast<char>(0x80 | ((cp >> 6) & 0x3F)), static_cast<char>(0x80 | (cp & 0x3F))};
}
[[nodiscard]] std::size_t first_cp_bytes(std::string_view text) {
  if (text.empty()) return 0;
  const unsigned char first = static_cast<unsigned char>(text[0]);
  if (first < 0x80) return 1;
  if ((first & 0xE0) == 0xC0) return text.size() >= 2 ? 2 : 1;
  if ((first & 0xF0) == 0xE0) return text.size() >= 3 ? 3 : 1;
  if ((first & 0xF8) == 0xF0) return text.size() >= 4 ? 4 : 1;
  return 1;
}
[[nodiscard]] std::string ascii_lower(std::string value) {
  for (char& ch : value) if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch - 'A' + 'a');
  return value;
}
[[nodiscard]] std::string ascii_upper(std::string value) {
  for (char& ch : value) if (ch >= 'a' && ch <= 'z') ch = static_cast<char>(ch - 'a' + 'A');
  return value;
}
[[nodiscard]] std::string key_id(int mask, const std::string& key) {
  std::string id;
  if (mask & CTRL) id += "ctrl+";
  if (mask & ALT) id += "alt+";
  if (mask & SHIFT) id += "shift+";
  if (mask & SUPER) id += "super+";
  return id + key;
}
[[nodiscard]] KeyEvent make_event(std::string id, std::string raw, std::string kind = "press",
                                  std::optional<std::string> text = std::nullopt) {
  KeyEvent event;
  event.id = std::move(id);
  event.raw = std::move(raw);
  event.kind = std::move(kind);
  event.text = std::move(text);
  return event;
}
[[nodiscard]] KeyEvent printable(const std::string& ch, const std::string& raw, int mask = 0,
                                 const std::string& kind = "press") {
  if (ch == " ") return make_event(key_id(mask, "space"), raw, kind, (mask & ~SHIFT) != 0 ? std::nullopt : std::optional<std::string>(" "));
  const std::string lower = ascii_lower(ch);
  const bool upper = ch != lower && ch.size() == 1 && ch[0] >= 'A' && ch[0] <= 'Z';
  const std::string key = upper ? lower : ch;
  const int full_mask = upper ? (mask | SHIFT) : mask;
  return make_event(key_id(full_mask, key), raw, kind,
                    (mask & ~SHIFT) != 0 ? std::nullopt : std::optional<std::string>(ch));
}
[[nodiscard]] std::optional<std::string> control_byte(std::uint32_t code) {
  switch (code) {
    case 0x1b: return std::string("escape");
    case 0x09: return std::string("tab");
    case 0x0d:
    case 0x0a: return std::string("enter");
    case 0x00: return std::string("ctrl+space");
    case 0x7f: return std::string("backspace");
    case 0x08: return std::string("backspace");
    case 28: return std::string("ctrl+\\");
    case 29: return std::string("ctrl+]");
    case 30: return std::string("ctrl+^");
    case 31: return std::string("ctrl+_");
    default: break;
  }
  if (code >= 1 && code <= 26) return "ctrl+" + std::string(1, static_cast<char>(code + 96));
  return std::nullopt;
}
[[nodiscard]] std::optional<KeyEvent> single_char(const std::string& seq) {
  const std::uint32_t code = first_cp(seq);
  if (code < 0x20 || code == 0x7f) {
    const auto id = control_byte(code);
    return id.has_value() ? std::optional<KeyEvent>(make_event(*id, seq)) : std::nullopt;
  }
  if (code >= 0x80 && code < 0xa0) return std::nullopt;
  return printable(seq, seq);
}
[[nodiscard]] std::optional<KeyEvent> alt_chord(const std::string& seq) {
  const std::string rest = seq.substr(first_cp_bytes(seq));
  if (rest.empty()) return std::nullopt;
  const std::uint32_t code = first_cp(rest);
  switch (code) {
    case 0x7f:
    case 0x08: return make_event("alt+backspace", seq);
    case 0x0d:
    case 0x0a: return make_event("alt+enter", seq);
    case 0x09: return make_event("alt+tab", seq);
    case 0x20: return make_event("alt+space", seq);
    case 0x00: return make_event("ctrl+alt+space", seq);
    default: break;
  }
  if (rest == "B") return make_event("alt+left", seq);
  if (rest == "F") return make_event("alt+right", seq);
  if (code >= 1 && code <= 26) return make_event("ctrl+alt+" + std::string(1, static_cast<char>(code + 96)), seq);
  if (code < 0x20 || (code >= 0x7f && code < 0xa0)) return std::nullopt;
  return printable(rest, seq, ALT);
}
[[nodiscard]] std::optional<int> to_int(std::string_view text) {
  if (text.empty()) return std::nullopt;
  std::string copy(text);
  char* finish = nullptr;
  const double value = std::strtod(copy.c_str(), &finish);
  if (finish == nullptr || *finish != '\0' || !std::isfinite(value) || std::trunc(value) != value) return std::nullopt;
  return static_cast<int>(value);
}
[[nodiscard]] std::vector<std::string> split(const std::string& text, char delimiter) {
  std::vector<std::string> parts;
  std::size_t start = 0;
  for (;;) {
    const std::size_t at = text.find(delimiter, start);
    if (at == std::string::npos) { parts.push_back(text.substr(start)); break; }
    parts.push_back(text.substr(start, at - start));
    start = at + 1;
  }
  return parts;
}
[[nodiscard]] std::string field(const std::vector<std::string>& parts, std::size_t index) {
  return index < parts.size() ? parts[index] : std::string();
}
[[nodiscard]] std::optional<std::string> event_kind(const std::optional<int>& value) {
  if (!value.has_value() || *value == 1) return std::string("press");
  if (*value == 2) return std::string("repeat");
  if (*value == 3) return std::string("release");
  return std::nullopt;
}
[[nodiscard]] std::string codepoint_name(std::uint32_t cp, bool& ok) {
  ok = true;
  switch (cp) {
    case 27: return "escape";
    case 13: return "enter";
    case 9: return "tab";
    case 127:
    case 8: return "backspace";
    case 32: return "space";
    default: break;
  }
  if (cp >= 57376 && cp <= 57398) return "f" + std::to_string(cp - 57376 + 13);
  if (cp >= 57344 && cp <= 63743) { ok = false; return ""; }
  if (cp < 0x20 || (cp >= 0x7f && cp < 0xa0) || cp > 0x10ffff) { ok = false; return ""; }
  return cp_utf8(cp);
}
struct Keypad {
  std::optional<std::string> text;
  std::optional<std::string> nav;
};
[[nodiscard]] std::optional<Keypad> keypad_of(std::uint32_t cp) {
  switch (cp) {
    case 57399: return Keypad{std::string("0"), std::string("insert")};
    case 57400: return Keypad{std::string("1"), std::string("end")};
    case 57401: return Keypad{std::string("2"), std::string("down")};
    case 57402: return Keypad{std::string("3"), std::string("pageDown")};
    case 57403: return Keypad{std::string("4"), std::string("left")};
    case 57404: return Keypad{std::string("5"), std::string("clear")};
    case 57405: return Keypad{std::string("6"), std::string("right")};
    case 57406: return Keypad{std::string("7"), std::string("home")};
    case 57407: return Keypad{std::string("8"), std::string("up")};
    case 57408: return Keypad{std::string("9"), std::string("pageUp")};
    case 57409: return Keypad{std::string("."), std::string("delete")};
    case 57410: return Keypad{std::string("/"), std::nullopt};
    case 57411: return Keypad{std::string("*"), std::nullopt};
    case 57412: return Keypad{std::string("-"), std::nullopt};
    case 57413: return Keypad{std::string("+"), std::nullopt};
    case 57414: return Keypad{std::nullopt, std::string("enter")};
    case 57415: return Keypad{std::string("="), std::nullopt};
    case 57416: return Keypad{std::string(","), std::nullopt};
    case 57417: return Keypad{std::nullopt, std::string("left")};
    case 57418: return Keypad{std::nullopt, std::string("right")};
    case 57419: return Keypad{std::nullopt, std::string("up")};
    case 57420: return Keypad{std::nullopt, std::string("down")};
    case 57421: return Keypad{std::nullopt, std::string("pageUp")};
    case 57422: return Keypad{std::nullopt, std::string("pageDown")};
    case 57423: return Keypad{std::nullopt, std::string("home")};
    case 57424: return Keypad{std::nullopt, std::string("end")};
    case 57425: return Keypad{std::nullopt, std::string("insert")};
    case 57426: return Keypad{std::nullopt, std::string("delete")};
    case 57427: return Keypad{std::nullopt, std::string("clear")};
    default: return std::nullopt;
  }
}
[[nodiscard]] std::optional<KeyEvent> codepoint_key(const std::string& raw, std::uint32_t cp, int mods,
                                                    const std::string& kind,
                                                    std::optional<int> shifted = std::nullopt,
                                                    std::optional<int> base = std::nullopt,
                                                    const std::optional<std::vector<std::uint32_t>>& text_cps = std::nullopt) {
  const int full_mask = mods - 1;
  if (full_mask < 0 || (full_mask & (HYPER | META)) != 0) return std::nullopt;
  const int mask = full_mask & ~LOCKS;
  if (const auto keypad = keypad_of(cp); keypad.has_value()) {
    if (keypad->text.has_value()) {
      if (mask == 0) return make_event(*keypad->text, raw, kind, *keypad->text);
      if (!keypad->nav.has_value()) return make_event(key_id(mask, *keypad->text), raw, kind);
    }
    return keypad->nav.has_value() ? std::optional<KeyEvent>(make_event(key_id(mask, *keypad->nav), raw, kind))
                                  : std::nullopt;
  }
  bool ok = true;
  const std::string name = codepoint_name(cp, ok);
  if (!ok) return std::nullopt;
  auto text_of = [&]() -> std::optional<std::string> {
    if ((mask & ~SHIFT) != 0) return std::nullopt;
    if (text_cps.has_value() && !text_cps->empty()) {
      std::string out;
      for (std::uint32_t c : *text_cps) out += cp_utf8(c);
      return out;
    }
    if (utf16_len(name) > 1 && name != "space") return std::nullopt;
    if (name == "space") return std::string(" ");
    if ((mask & SHIFT) != 0) {
      if (shifted.has_value()) return cp_utf8(static_cast<std::uint32_t>(*shifted));
      return ascii_upper(name);
    }
    if ((full_mask & 64) != 0 && name.size() == 1 && ((name[0] >= 'a' && name[0] <= 'z') || (name[0] >= 'A' && name[0] <= 'Z'))) {
      return ascii_upper(name);
    }
    return name;
  };
  const auto text = text_of();
  if (utf16_len(name) > 1) return make_event(key_id(mask, name), raw, kind, text);
  std::string key = name;
  if ((mask & ~SHIFT) != 0 && cp >= 128 && base.has_value()) {
    bool base_ok = true;
    const std::string base_name = codepoint_name(static_cast<std::uint32_t>(*base), base_ok);
    key = base_ok ? base_name : name;
  }
  key = ascii_lower(key);
  if (mask == SHIFT && !(key.size() == 1 && key[0] >= 'a' && key[0] <= 'z')) {
    const std::string typed = text.has_value() ? *text : key;
    return make_event(typed == " " ? "shift+space" : typed, raw, kind, text);
  }
  return make_event(key_id(mask, key), raw, kind, text);
}
[[nodiscard]] std::optional<KeyEvent> decode_csi_u(const std::string& seq, const std::string& params) {
  const auto parts = split(params, ';');
  const std::string key_field = field(parts, 0);
  const std::string mod_field = parts.size() > 1 ? parts[1] : std::string();
  const std::string text_field = parts.size() > 2 ? parts[2] : std::string();
  const auto key_parts = split(key_field, ':');
  const auto cp = to_int(field(key_parts, 0));
  if (!cp.has_value()) return std::nullopt;
  const auto mod_parts = split(mod_field, ':');
  const auto kind = event_kind(to_int(field(mod_parts, 1)));
  if (!kind.has_value()) return std::nullopt;
  std::optional<std::vector<std::uint32_t>> text_cps;
  if (!text_field.empty()) {
    text_cps.emplace();
    for (const std::string& piece : split(text_field, ':')) {
      const auto value = to_int(piece);
      if (value.has_value()) text_cps->push_back(static_cast<std::uint32_t>(*value));
    }
  }
  return codepoint_key(seq, static_cast<std::uint32_t>(*cp), to_int(field(mod_parts, 0)).value_or(1), *kind,
                       to_int(field(key_parts, 1)), to_int(field(key_parts, 2)), text_cps);
}
[[nodiscard]] const char* letter_key(const std::string& final) {
  if (final == "A") return "up";
  if (final == "B") return "down";
  if (final == "C") return "right";
  if (final == "D") return "left";
  if (final == "E") return "clear";
  if (final == "F") return "end";
  if (final == "H") return "home";
  if (final == "P") return "f1";
  if (final == "Q") return "f2";
  if (final == "R") return "f3";
  if (final == "S") return "f4";
  return nullptr;
}
[[nodiscard]] std::optional<std::string> tilde_key(int number) {
  switch (number) {
    case 1: return std::string("home");
    case 2: return std::string("insert");
    case 3: return std::string("delete");
    case 4: return std::string("end");
    case 5: return std::string("pageUp");
    case 6: return std::string("pageDown");
    case 7: return std::string("home");
    case 8: return std::string("end");
    case 11: return std::string("f1");
    case 12: return std::string("f2");
    case 13: return std::string("f3");
    case 14: return std::string("f4");
    case 15: return std::string("f5");
    case 17: return std::string("f6");
    case 18: return std::string("f7");
    case 19: return std::string("f8");
    case 20: return std::string("f9");
    case 21: return std::string("f10");
    case 23: return std::string("f11");
    case 24: return std::string("f12");
    case 25: return std::string("f13");
    case 26: return std::string("f14");
    case 28: return std::string("f15");
    case 29: return std::string("f16");
    case 31: return std::string("f17");
    case 32: return std::string("f18");
    case 33: return std::string("f19");
    case 34: return std::string("f20");
    default: return std::nullopt;
  }
}
[[nodiscard]] std::optional<KeyEvent> decode_csi(const std::string& seq) {
  const std::string body = seq.substr(2);
  if (body.empty()) return std::nullopt;
  if (body[0] == '[') {
    const std::string rest = body.substr(1);
    std::optional<std::string> name;
    if (rest == "A") name = "f1";
    else if (rest == "B") name = "f2";
    else if (rest == "C") name = "f3";
    else if (rest == "D") name = "f4";
    else if (rest == "E") name = "f5";
    else {
      const auto number = to_int(body.size() > 2 ? body.substr(1, body.size() - 2) : std::string());
      if (number.has_value()) name = tilde_key(*number);
    }
    if (name.has_value() && body.size() >= 2) return make_event(*name, seq);
    return std::nullopt;
  }
  const char final = body.back();
  const std::string params = body.substr(0, body.size() - 1);
  for (const char ch : params) {
    if (!((ch >= '0' && ch <= '9') || ch == ';' || ch == ':')) return std::nullopt;
  }
  if (final == 'u') return decode_csi_u(seq, params);
  const auto fields = split(params, ';');
  if (final == '~') {
    const auto first_parts = split(field(fields, 0), ':');
    const auto number = to_int(field(first_parts, 0));
    if (!number.has_value()) return std::nullopt;
    if (*number == 27) {
      const auto mods = to_int(field(fields, 1));
      const auto cp = to_int(field(fields, 2));
      if (!mods.has_value() || !cp.has_value()) return std::nullopt;
      return codepoint_key(seq, static_cast<std::uint32_t>(*cp), *mods, "press");
    }
    std::optional<std::string> name;
    if (*number == 13 && fields.size() > 1) name = "enter";
    else name = tilde_key(*number);
    if (!name.has_value()) return std::nullopt;
    const auto mod_parts = split(field(fields, 1), ':');
    const auto kind = event_kind(to_int(field(mod_parts, 1)));
    const int mask = to_int(field(mod_parts, 0)).value_or(1) - 1;
    if (!kind.has_value() || mask < 0 || (mask & (HYPER | META)) != 0) return std::nullopt;
    return make_event(key_id(mask & ~LOCKS, *name), seq, *kind);
  }
  if (final == '$' || final == '^') {
    const auto number = to_int(params);
    if (!number.has_value()) return std::nullopt;
    const auto name = tilde_key(*number);
    if (!name.has_value()) return std::nullopt;
    return make_event(key_id(final == '$' ? SHIFT : CTRL, *name), seq);
  }
  if (final == 'Z') {
    const auto mod_parts = split(fields.size() > 1 ? fields[1] : std::string(), ':');
    const int mask = to_int(field(mod_parts, 0)).value_or(1) - 1;
    if (mask < 0) return std::nullopt;
    return make_event(key_id((mask & ~LOCKS) | SHIFT, "tab"), seq);
  }
  if (params.empty()) {
    if (final == 'a') return make_event("shift+up", seq);
    if (final == 'b') return make_event("shift+down", seq);
    if (final == 'c') return make_event("shift+right", seq);
    if (final == 'd') return make_event("shift+left", seq);
    if (final == 'e') return make_event("shift+clear", seq);
  }
  const std::string final_text(1, final);
  const char* letter = letter_key(final_text);
  if (letter == nullptr) return std::nullopt;
  if (fields.size() > 2) return std::nullopt;
  const auto mod_parts = split(fields.size() > 1 ? fields[1] : std::string(), ':');
  const auto kind = event_kind(to_int(field(mod_parts, 1)));
  const int mask = to_int(field(mod_parts, 0)).value_or(1) - 1;
  if (!kind.has_value() || mask < 0 || (mask & (HYPER | META)) != 0) return std::nullopt;
  return make_event(key_id(mask & ~LOCKS, letter), seq, *kind);
}
[[nodiscard]] std::optional<KeyEvent> decode_key(const std::string& seq) {
  if (seq.empty()) return std::nullopt;
  if (seq[0] != '\x1b') {
    if (utf16_len(seq) == 1) return single_char(seq);
    return std::nullopt;
  }
  if (utf16_len(seq) == 1) return make_event("escape", seq);
  const unsigned char second = static_cast<unsigned char>(seq[1]);
  if (utf16_len(seq) == 2) return alt_chord(seq);
  if (second == '[') return decode_csi(seq);
  if (second == 'O' && utf16_len(seq) == 3) {
    const char key = seq.back();
    static const char* const keys[][2] = {
        {"A", "up"}, {"B", "down"}, {"C", "right"}, {"D", "left"}, {"H", "home"}, {"F", "end"}, {"E", "clear"},
        {"P", "f1"}, {"Q", "f2"}, {"R", "f3"}, {"S", "f4"}, {"M", "enter"}, {"a", "ctrl+up"}, {"b", "ctrl+down"},
        {"c", "ctrl+right"}, {"d", "ctrl+left"}, {"e", "ctrl+clear"}, {"j", "*"}, {"k", "+"}, {"m", "-"},
        {"n", "."}, {"o", "/"}, {"X", "="}, {"p", "0"}, {"q", "1"}, {"r", "2"}, {"s", "3"}, {"t", "4"},
        {"u", "5"}, {"v", "6"}, {"w", "7"}, {"x", "8"}, {"y", "9"}};
    for (const auto& entry : keys) {
      if (entry[0][0] != key) continue;
      const std::string name = entry[1];
      if (name.size() == 1) return make_event(name, seq, "press", name);
      return make_event(name, seq);
    }
    return std::nullopt;
  }
  if (second == '\x1b' && utf16_len(seq) > 2 && (seq[2] == '[' || seq[2] == 'O')) {
    const auto inner = decode_key(seq.substr(1));
    if (!inner.has_value()) return std::nullopt;
    const std::string id = inner->id.rfind("ctrl+", 0) == 0 ? "ctrl+alt+" + inner->id.substr(5)
                                                           : "alt+" + inner->id;
    return make_event(id, seq, inner->kind);
  }
  const std::string rest = seq.substr(first_cp_bytes(seq));
  if (utf16_len(cp_utf8(first_cp(rest))) == utf16_len(rest)) return alt_chord(seq);
  return std::nullopt;
}
[[nodiscard]] bool combining(std::uint32_t cp) {
  return (cp >= 0x0300 && cp <= 0x036f) || (cp >= 0x0483 && cp <= 0x0489) ||
         (cp >= 0x1ab0 && cp <= 0x1aff) || (cp >= 0x1dc0 && cp <= 0x1dff) ||
         (cp >= 0x20d0 && cp <= 0x20ff) || (cp >= 0xfe20 && cp <= 0xfe2f) ||
         (cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0x1f3fb && cp <= 0x1f3ff);
}
struct Segment {
  std::size_t index = 0;
  std::string text;
};
[[nodiscard]] std::vector<Segment> segment_graphemes(std::string_view data) {
  std::vector<Segment> out;
  std::size_t index = 0;
  while (index < data.size()) {
    const std::size_t start = index;
    std::uint32_t cp = first_cp(data.substr(index));
    bool previous_zwj = false;
    bool regional = cp >= 0x1f1e6 && cp <= 0x1f1ff;
    index += first_cp_bytes(data.substr(index));
    while (index < data.size()) {
      const std::uint32_t next = first_cp(data.substr(index));
      const bool next_is_zwj = next == 0x200d;
      const bool join = previous_zwj || next_is_zwj || combining(next) ||
                        (regional && next >= 0x1f1e6 && next <= 0x1f1ff);
      if (!join) break;
      index += first_cp_bytes(data.substr(index));
      previous_zwj = next_is_zwj;
      if (regional && next >= 0x1f1e6 && next <= 0x1f1ff) regional = false;
    }
    out.push_back(Segment{start, std::string(data.substr(start, index - start))});
  }
  return out;
}
[[nodiscard]] std::optional<std::size_t> match_csi(std::string_view data, std::size_t index) {
  if (index + 2 >= data.size()) return std::nullopt;
  if (data[index] != '\x1b' || data[index + 1] != '[') return std::nullopt;
  std::size_t pos = index + 2;
  while (pos < data.size()) {
    const char ch = data[pos];
    if ((ch >= '0' && ch <= '9') || ch == ':' || ch == ';' || ch == '<' || ch == '=' || ch == '>' || ch == '?') ++pos;
    else break;
  }
  while (pos < data.size() && data[pos] >= 0x20 && data[pos] <= 0x2f) ++pos;
  if (pos >= data.size()) return std::nullopt;
  const unsigned char final_byte = static_cast<unsigned char>(data[pos]);
  if (final_byte < 0x40 || final_byte > 0x7e) return std::nullopt;
  return pos + 1 - index;
}
[[nodiscard]] std::optional<std::size_t> match_ss3(std::string_view data, std::size_t index) {
  if (index + 3 > data.size()) return std::nullopt;
  if (data[index] != '\x1b' || data[index + 1] != 'O') return std::nullopt;
  const unsigned char ch = static_cast<unsigned char>(data[index + 2]);
  if (ch < 0x20 || ch > 0x7e) return std::nullopt;
  return 3;
}
[[nodiscard]] Json event_json(const KeyEvent& event) {
  Json::Object out;
  out.emplace_back("id", Json::string(event.id));
  out.emplace_back("raw", Json::string(event.raw));
  if (event.text.has_value()) out.emplace_back("text", Json::string(*event.text));
  out.emplace_back("kind", Json::string(event.kind));
  return Json::object(std::move(out));
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> decodeKeyStream(std::string_view data) {
  Json::Array events;
  if (data.empty()) return Json::array();
  const auto segments = segment_graphemes(data);
  std::size_t segment_index = 0;
  std::size_t index = 0;
  while (index < data.size()) {
    while (segment_index < segments.size() && segments[segment_index].index < index) ++segment_index;
    if (data[index] == '\x1b') {
      const auto csi = match_csi(data, index);
      if (csi.has_value()) {
        const auto decoded = decode_key(std::string(data.substr(index, *csi)));
        if (decoded.has_value()) events.emplace_back(event_json(*decoded));
        index += *csi;
        continue;
      }
      const auto ss3 = match_ss3(data, index);
      if (ss3.has_value()) {
        const auto decoded = decode_key(std::string(data.substr(index, *ss3)));
        if (decoded.has_value()) events.emplace_back(event_json(*decoded));
        index += *ss3;
        continue;
      }
      if (data.size() == index + 1) {
        const auto decoded = decode_key("\x1b");
        events.emplace_back(event_json(decoded.has_value() ? *decoded : make_event("escape", "\x1b")));
        index += 1;
        continue;
      }
      const std::string rest = std::string(data.substr(index + 1));
      const auto rest_segments = segment_graphemes(rest);
      const std::string chars = rest_segments.empty() ? std::string() : rest_segments[0].text;
      const std::string alt = "\x1b" + chars;
      const auto decoded = decode_key(alt);
      if (decoded.has_value() && decoded->id != "escape") {
        events.emplace_back(event_json(*decoded));
      } else {
        events.emplace_back(event_json(make_event("escape", "\x1b")));
        index += 1;
        continue;
      }
      index += 1 + chars.size();
      continue;
    }
    const unsigned char byte = static_cast<unsigned char>(data[index]);
    if (byte < 0x20 || byte == 0x7f) {
      const std::string single(1, static_cast<char>(byte));
      const auto decoded = decode_key(single);
      if (decoded.has_value()) events.emplace_back(event_json(*decoded));
      index += 1;
      continue;
    }
    std::string segment;
    if (segment_index < segments.size() && segments[segment_index].index == index) {
      segment = segments[segment_index].text;
    } else {
      const std::size_t length = first_cp_bytes(data.substr(index));
      segment = std::string(data.substr(index, length));
    }
    const auto decoded = decode_key(segment);
    events.emplace_back(event_json(decoded.has_value() ? *decoded
                                                       : make_event(segment, segment, "press", segment)));
    index += segment.size();
  }
  return Json::array(std::move(events));
}
}  // namespace editor
