// Port of src.terminal.core.mouse (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module mouse;
namespace mouse {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
struct SgrEvent {
  int button;
  double col;
  double row;
  bool release;
};
[[nodiscard]] bool parse_digits(std::string_view text, std::size_t& pos, unsigned long long& out) {
  const std::size_t start = pos;
  unsigned long long value = 0;
  while (pos < text.size() && text[pos] >= '0' && text[pos] <= '9') {
    value = value * 10ULL + static_cast<unsigned long long>(text[pos] - '0');
    ++pos;
  }
  if (pos == start) return false;
  out = value;
  return true;
}
[[nodiscard]] std::optional<SgrEvent> parse_sgr(std::string_view data) {
  if (!data.starts_with("\x1b[<")) return std::nullopt;
  std::size_t pos = 3;
  unsigned long long code = 0, x = 0, y = 0;
  if (!parse_digits(data, pos, code)) return std::nullopt;
  if (pos >= data.size() || data[pos] != ';') return std::nullopt;
  ++pos;
  if (!parse_digits(data, pos, x)) return std::nullopt;
  if (pos >= data.size() || data[pos] != ';') return std::nullopt;
  ++pos;
  if (!parse_digits(data, pos, y)) return std::nullopt;
  if (pos + 1 != data.size() || (data[pos] != 'M' && data[pos] != 'm')) return std::nullopt;
  const bool released = data[pos] == 'm';
  if (x < 1 || y < 1) return std::nullopt;
  const int code_value = static_cast<int>(code);
  const int low = code_value & 3;
  const bool shift = (code_value & 4) != 0;
  const bool alt = (code_value & 8) != 0;
  const bool ctrl = (code_value & 16) != 0;
  const bool motion = (code_value & 32) != 0;
  int button = 0;
  bool release = false;
  if ((code_value & 64) != 0) {
    button = 64 + low;
    release = released;
  } else {
    enum class Action { Press, Drag, Move, Release };
    Action action = Action::Press;
    if (motion) action = low == 3 ? Action::Move : Action::Drag;
    else if (released || low == 3) action = Action::Release;
    else action = Action::Press;
    button = low;
    if (shift) button |= 4;
    if (alt) button |= 8;
    if (ctrl) button |= 16;
    if (action == Action::Drag || action == Action::Move) button |= 32;
    release = action == Action::Release || released;
  }
  return SgrEvent{button, static_cast<double>(x - 1), static_cast<double>(y - 1), release};
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> pointerReport(std::string_view data, const cppan::Json& command) {
  if (!data.starts_with("\x1b[")) return opaque_undefined();
  std::optional<SgrEvent> sgr;
  if (data.starts_with("\x1b[<")) sgr = parse_sgr(data);
  if (!sgr.has_value() && !(data.starts_with("\x1b[M") && data.size() == 6)) return opaque_undefined();
  double button = 0.0;
  double column = 0.0;
  double row = 0.0;
  bool release = false;
  if (sgr.has_value()) {
    button = static_cast<double>(sgr->button);
    column = sgr->col;
    row = sgr->row;
    release = sgr->release;
  } else {
    button = static_cast<double>(static_cast<unsigned char>(data[3])) - 32.0;
    column = static_cast<double>(static_cast<unsigned char>(data[4])) - 33.0;
    row = static_cast<double>(static_cast<unsigned char>(data[5])) - 33.0;
  }
  const int button_int = static_cast<int>(button);
  const int base = button_int & ~28;
  std::string action = "other";
  if (release) {
    if (base == 0 || base == 3 || base == 32) action = "release";
  } else if (base == 3) {
    action = "release";
  } else if ((base & ~32) == 64) {
    action = "up";
  } else if ((base & ~32) == 65) {
    action = "down";
  } else if (button_int == 8 || button_int == 16 || (button_int == 0 && !command.is_null())) {
    if (button_int == 0 && !command.is_null()) {
      return cppan::unexpected(type_error("command?.down is not a function"));
    }
    Json::Object out;
    out.emplace_back("action", Json::string("press"));
    out.emplace_back("row", Json::real(row));
    out.emplace_back("column", Json::real(column));
    const char* modifier = button_int == 8 ? "meta" : button_int == 16 ? "ctrl" : "super";
    out.emplace_back("modifier", Json::string(modifier));
    return Json::object(std::move(out));
  } else if (button_int == 0) {
    action = "press";
  } else if (base == 32) {
    action = "drag";
  }
  Json::Object out;
  out.emplace_back("action", Json::string(action));
  out.emplace_back("row", Json::real(row));
  out.emplace_back("column", Json::real(column));
  return Json::object(std::move(out));
}
[[nodiscard]] const cppan::Json* pointerReportFast(std::string_view data, const cppan::Json& command) {
  if (!data.starts_with("\x1b[")) return nullptr;
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> result = pointerReport(data, command);
  if (!result.has_value()) throw result.error();
  storage = *result;
  if (storage.is_object() && storage.as_object().size() == 1) {
    const cppan::Json* marker = storage.find("$opaque");
    if (marker != nullptr && marker->is_string() && marker->as_string() == "undefined") return nullptr;
  }
  return &storage;
}
}  // namespace mouse
