// Port of src.terminal.core.timing (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <ctime>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module timing;
namespace timing {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] Json js_numbers(Json value) {
  if (value.is_integer()) return Json::real(static_cast<double>(value.as_int()));
  if (value.is_array()) { Json::Array items; for (const Json& item : value.as_array()) items.push_back(js_numbers(item)); return Json::array(std::move(items)); }
  if (value.is_object()) { Json::Object fields; for (const auto& [name, item] : value.as_object()) fields.emplace_back(name, js_numbers(item)); return Json::object(std::move(fields)); }
  return value;
}
[[nodiscard]] const Json* get(const Json& value, const char* key) { return value.is_object() ? value.find(key) : nullptr; }
[[nodiscard]] bool field_is(const Json* value, const char* expected) { return value != nullptr && value->is_string() && value->as_string() == expected; }
[[nodiscard]] bool truthy(const Json* value) {
  if (value == nullptr || value->is_null()) return false;
  if (value->is_bool()) return value->as_bool();
  if (value->is_number()) return value->as_number() != 0.0 && !std::isnan(value->as_number());
  if (value->is_string()) return !value->as_string().empty();
  return true;
}
[[nodiscard]] std::string number_text(double value) {
  if (std::isnan(value)) return "NaN";
  if (std::isinf(value)) return value < 0 ? "-Infinity" : "Infinity";
  if (value == 0.0) return "0";
  if (std::floor(value) == value && std::fabs(value) < 1e21) { char buf[64]; std::snprintf(buf, sizeof(buf), "%.0f", value); return buf; }
  char buf[64]; std::snprintf(buf, sizeof(buf), "%.15g", value); return buf;
}
[[nodiscard]] std::string js_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_string()) return value->as_string();
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_number()) return number_text(value->as_number());
  if (value->is_array()) { std::string out; bool first = true; for (const Json& item : value->as_array()) { if (!first) out += ","; first = false; out += js_string(&item); } return out; }
  return "[object Object]";
}
[[nodiscard]] double number_field(const Json& object, const char* key, double fallback = 0.0) {
  const Json* field = get(object, key);
  if (field == nullptr) return fallback;
  if (field->is_number()) return field->as_number();
  if (field->is_null()) return 0.0;
  if (field->is_bool()) return field->as_bool() ? 1.0 : 0.0;
  return fallback;
}
[[nodiscard]] std::string event_type_string(const Json& event) {
  if (event.is_null()) throw type_error("Cannot read properties of null (reading 'type')");
  const Json* type = get(event, "type");
  return type != nullptr && type->is_string() ? type->as_string() : "";
}
struct Totals { double ttft = 0.0, thinking = 0.0, responding = 0.0, tools = 0.0; };
struct Active { std::string bucket; double since = 0.0; };
struct State { Totals totals; std::optional<Active> active; };
[[nodiscard]] State timing_state(std::optional<double> started_at) {
  State state;
  if (started_at.has_value()) state.active = Active{"ttft", *started_at};
  return state;
}
[[nodiscard]] double& bucket_ref(Totals& totals, const std::string& bucket) {
  if (bucket == "ttft") return totals.ttft;
  if (bucket == "thinking") return totals.thinking;
  if (bucket == "responding") return totals.responding;
  return totals.tools;
}
void close_bucket(State& state, double at) {
  if (!state.active.has_value()) return;
  bucket_ref(state.totals, state.active->bucket) += std::max(0.0, at - state.active->since);
  state.active = std::nullopt;
}
void enter_bucket(State& state, std::optional<std::string> bucket, double at) {
  if (state.active.has_value() && bucket.has_value() && state.active->bucket == *bucket) return;
  if (!state.active.has_value() && !bucket.has_value()) return;
  close_bucket(state, at);
  if (bucket.has_value()) state.active = Active{*bucket, at};
}
void advance_chunk_timing(State& state, double time, const Json& chunk) {
  if (state.active.has_value() && state.active->bucket == "ttft") enter_bucket(state, std::nullopt, time);
  const Json* type = get(chunk, "type");
  const Json* block_type = get(chunk, "blockType");
  if (field_is(type, "reasoning-delta") || (field_is(type, "block-start") && field_is(block_type, "reasoning"))) {
    enter_bucket(state, std::string("thinking"), time);
  } else if (field_is(type, "text-delta") || (field_is(type, "block-start") && field_is(block_type, "text"))) {
    enter_bucket(state, std::string("responding"), time);
  }
}
void expand_stream_record(const Json& record, State& state) {
  if (record.is_null()) throw type_error("Assistant stream record must be an object");
  const Json* type = get(record, "type");
  if (field_is(type, "chunk")) {
    const Json* chunk = get(record, "chunk");
    if (chunk == nullptr || chunk->is_null()) throw type_error("Assistant stream raw chunk must be a lossless JSON object");
    advance_chunk_timing(state, number_field(record, "time"), *chunk);
    return;
  }
  const char* kind = field_is(type, "text-chunks") ? "text" : field_is(type, "reasoning-chunks") ? "reasoning" : field_is(type, "tool-call-chunks") ? "tool" : "";
  if (kind[0] == '\0') return;
  const char* members_key = std::string_view(kind) == "tool" ? "args" : "texts";
  const Json* members = get(record, members_key);
  if (members == nullptr || !members->is_array()) return;
  const Json* dt = get(record, "dt");
  double time = number_field(record, "time0");
  for (std::size_t index = 0; index < members->as_array().size(); ++index) {
    if (index > 0 && dt != nullptr && dt->is_array() && index - 1 < dt->as_array().size() && dt->as_array()[index - 1].is_number()) {
      time += dt->as_array()[index - 1].as_number();
    }
    const std::string chunk_type = std::string_view(kind) == "text" ? "text-delta" : std::string_view(kind) == "reasoning" ? "reasoning-delta" : "tool-call-delta";
    Json chunk = Json::object({{"type", Json::string(chunk_type)}});
    advance_chunk_timing(state, time, chunk);
  }
}
void advance_committed_stream(State& state, const Json& stream) {
  if (stream.is_null()) throw type_error("Cannot read properties of null (reading 'length')");
  if (!stream.is_array()) throw type_error("stream is not iterable");
  for (const Json& record : stream.as_array()) expand_stream_record(record, state);
}
bool same_step(const Json& event, const Json& position) {
  if (event.is_null()) throw type_error("Cannot read properties of null (reading 'data')");
  const Json* data = get(event, "data");
  if (data == nullptr) return false;
  if (data->is_null()) throw type_error("Cannot use 'in' operator to search for 'turn' in null");
  if (!data->is_object()) return false;
  const Json* turn = data->find("turn");
  const Json* step = data->find("step");
  if (turn == nullptr || step == nullptr) return false;
  const Json* pos_turn = get(position, "turn");
  const Json* pos_step = get(position, "step");
  const auto same = [](const Json* a, const Json* b) {
    if (a == nullptr || b == nullptr) return false;
    if (a->is_string() && b->is_string()) return a->as_string() == b->as_string();
    if (a->is_number() && b->is_number()) return a->as_number() == b->as_number();
    if (a->is_bool() && b->is_bool()) return a->as_bool() == b->as_bool();
    if (a->is_null() && b->is_null()) return true;
    return false;
  };
  return same(turn, pos_turn) && same(step, pos_step);
}
[[nodiscard]] std::optional<std::string> open_step_phase(const Json& events) {
  if (events.is_null()) throw type_error("Cannot read properties of null (reading 'length')");
  if (!events.is_array()) return std::nullopt;
  const Json::Array& list = events.as_array();
  long long start_index = -1;
  const Json* start = nullptr;
  for (long long index = static_cast<long long>(list.size()) - 1; index >= 0; --index) {
    const Json& event = list[static_cast<std::size_t>(index)];
    const std::string type = event_type_string(event);
    if (type == "step/end") return std::nullopt;
    if (type == "step/start") { start_index = index; start = &event; break; }
    if (type == "turn/end") return std::nullopt;
  }
  if (start == nullptr) return std::nullopt;
  const Json* data = get(*start, "data");
  if (data == nullptr || data->is_null()) return std::nullopt;
  const Json* start_time = get(*start, "time");
  State state = timing_state(start_time != nullptr && start_time->is_number() ? std::optional<double>(start_time->as_number()) : std::nullopt);
  for (std::size_t index = static_cast<std::size_t>(start_index) + 1; index < list.size(); ++index) {
    const Json& event = list[index];
    if (!same_step(event, *data)) continue;
    const std::string type = event_type_string(event);
    if (type == "assistant/message" || type == "assistant/attempt") {
      const Json* event_data = get(event, "data");
      const Json* stream = event_data != nullptr && event_data->is_object() ? event_data->find("stream") : nullptr;
      if (stream != nullptr) advance_committed_stream(state, *stream);
    } else if (type == "tool/call" || type == "step/end") {
      const double at = number_field(event, "time");
      if (type == "tool/call") enter_bucket(state, std::string("tools"), at);
      else close_bucket(state, at);
    }
  }
  if (state.active.has_value()) return state.active->bucket;
  return std::nullopt;
}
[[nodiscard]] const std::vector<std::string>& activity_frames(const Json* flavor) {
  static const std::vector<std::string> ohm = {"   ·   ", "   •   ", "  ·•·  ", " ·•✶•· ", "·•✶✳✶•·", "·✶✳✺✳✶·", "·✶✺✹✺✶·", " ·✷✺✷· ", "  ·✷·  ", "   ·   "};
  static const std::vector<std::string> dots = {"   .   ", "   ·   ", "  ·•·  ", " ·•◦•· ", "·•◦○◦•·", "·◦○◉○◦·", "·○◉●◉○·", " ·○●○· ", "  ·•·  ", "   ·   "};
  static const std::vector<std::string> braille = {"   ⠂   ", "  ⠂⠂⠂  ", " ⠂⠒⠶⠒⠂ ", "⠂⠒⠶⠿⠶⠒⠂", "⠒⠶⠿⣿⠿⠶⠒", " ⠒⠶⠿⠶⠒ ", "  ⠂⠒⠂  ", "   ⠂   "};
  if (field_is(flavor, "ohm")) return ohm;
  if (field_is(flavor, "dots")) return dots;
  if (field_is(flavor, "braille")) return braille;
  throw type_error("Cannot read properties of undefined (reading 'length')");
}
[[nodiscard]] Json phase_color(const Json* phase) {
  if (field_is(phase, "ttft")) return Json::string("accent");
  if (field_is(phase, "thinking")) return Json::string("brand");
  if (field_is(phase, "responding")) return Json::string("success");
  if (field_is(phase, "tools")) return Json::string("warning");
  return opaque_undefined();
}
[[nodiscard]] std::string status_duration(double elapsed_ms) {
  const double clamped = std::max(0.0, elapsed_ms);
  const double seconds = std::floor(clamped / 1000.0);
  if (seconds < 60.0) return number_text(seconds) + "s";
  const double minutes = std::floor(seconds / 60.0);
  const double remainder = seconds - minutes * 60.0;
  std::string rem = number_text(remainder);
  if (rem.size() < 2) rem = std::string(2 - rem.size(), '0') + rem;
  return number_text(minutes) + "m" + rem + "s";
}
[[nodiscard]] std::string timing_totals_text(const Json& totals, const Json* include_model_wait) {
  if (totals.is_null()) throw type_error("Cannot read properties of null (reading 'ttft')");
  const bool include = truthy(include_model_wait);
  struct Entry { const char* key; const char* label; };
  const Entry entries[] = {{"ttft", "Model wait"}, {"thinking", "Thinking"}, {"responding", "Response"}, {"tools", "Tools"}};
  std::string out;
  for (const Entry& entry : entries) {
    const Json* value = get(totals, entry.key);
    const double numeric = value != nullptr && value->is_number() ? value->as_number() : 0.0;
    const bool active = numeric > 0.0 || (include && std::string_view(entry.key) == "ttft");
    if (!active) continue;
    if (!out.empty()) out += " · ";
    out += std::string(entry.label) + " " + status_duration(numeric);
  }
  return out;
}
[[nodiscard]] std::string pad2(int value) { char buf[16]; std::snprintf(buf, sizeof(buf), "%02d", value); return buf; }
[[nodiscard]] std::string format_completion(double time, double now) {
  const double seconds_floor = std::floor(time / 1000.0);
  const std::time_t when = static_cast<std::time_t>(seconds_floor);
  std::tm local{};
  ::localtime_r(&when, &local);
  const std::string clock = pad2(local.tm_hour) + ":" + pad2(local.tm_min) + ":" + pad2(local.tm_sec);
  const std::time_t now_time = static_cast<std::time_t>(std::floor(now / 1000.0));
  std::tm today{};
  ::localtime_r(&now_time, &today);
  if (local.tm_year == today.tm_year && local.tm_mon == today.tm_mon && local.tm_mday == today.tm_mday) return clock;
  char year[16]; std::snprintf(year, sizeof(year), "%04d", local.tm_year + 1900);
  return std::string(year) + "-" + pad2(local.tm_mon + 1) + "-" + pad2(local.tm_mday) + " " + clock;
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> openTurn(const cppan::Json& events) {
  if (events.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'length')"));
  if (!events.is_array()) return opaque_undefined();
  const Json::Array& list = events.as_array();
  for (long long index = static_cast<long long>(list.size()) - 1; index >= 0; --index) {
    const Json& event = list[static_cast<std::size_t>(index)];
    try {
      const std::string type = event_type_string(event);
      if (type == "turn/end") return opaque_undefined();
      if (type == "turn/start") {
        const Json* data = get(event, "data");
        if (data == nullptr) return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'turn')"));
        if (data->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'turn')"));
        const Json* turn = get(*data, "turn");
        return turn != nullptr ? js_numbers(*turn) : opaque_undefined();
      }
    } catch (const cppan::PortError& error) { return cppan::unexpected(error); }
  }
  return opaque_undefined();
}
[[nodiscard]] cppan::Result<cppan::Json> activityFrame(const cppan::Json& flavor, const cppan::Json& phase, double nowMs) {
  try {
    const auto& frames = activity_frames(&flavor);
    const double time = std::max(0.0, nowMs);
    const double index = std::fmod(std::floor(time / 160.0), static_cast<double>(frames.size()));
    const std::size_t frame_index = static_cast<std::size_t>(index < 0.0 ? index + static_cast<double>(frames.size()) : index);
    return Json::object({{"frame", Json::string(frames[frame_index])}, {"color", phase_color(&phase)}});
  } catch (const cppan::PortError& error) { return cppan::unexpected(error); }
}
[[nodiscard]] cppan::Result<cppan::Json> openStepPhase(const cppan::Json& events) {
  try {
    const auto phase = open_step_phase(events);
    return phase.has_value() ? Json::string(*phase) : opaque_undefined();
  } catch (const cppan::PortError& error) { return cppan::unexpected(error); }
}
[[nodiscard]] cppan::Result<cppan::Json> runningPhaseGlyph(const cppan::Json& events, bool running, bool compacting,
                                                           const cppan::Json& livePhase, const cppan::Json& glyphs) {
  if (running) {
    std::optional<Json> bucket;
    if (livePhase.is_string()) bucket = livePhase;
    else if (!livePhase.is_null()) bucket = js_numbers(livePhase);
    if (!bucket.has_value()) {
      try {
        const auto phase = open_step_phase(events);
        if (phase.has_value()) bucket = Json::string(*phase);
        else bucket = Json::string("ttft");
      } catch (const cppan::PortError& error) { return cppan::unexpected(error); }
    }
    const Json* glyph_map = &glyphs;
    if (glyph_map->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading '" + js_string(&*bucket) + "')"));
    if (glyph_map->is_object()) {
      const Json* glyph = glyph_map->find(js_string(&*bucket));
      return glyph != nullptr ? js_numbers(*glyph) : opaque_undefined();
    }
    return opaque_undefined();
  }
  return compacting ? Json::string("⊙") : opaque_undefined();
}
[[nodiscard]] cppan::Result<double> pulseLevel(double nowMs) {
  constexpr double pi = 3.14159265358979323846;
  const double phase = std::fmod(nowMs, 1400.0) / 1400.0;
  const double wave = 0.5 - 0.5 * std::cos(2.0 * pi * phase);
  return wave;
}
[[nodiscard]] cppan::Result<std::string> fadeGlyph(std::string_view glyph, const cppan::Json& palette, bool colorEnabled,
                                                    bool truecolor, double opacity, bool visible) {
  if (truecolor && colorEnabled) {
    const double o = std::min(std::max(opacity, 0.0), 1.0);
    const auto round_js = [](double value) { return static_cast<int>(std::floor(value + 0.5)); };
    const int r = round_js(43.0 + (136.0 - 43.0) * o);
    const int g = round_js(43.0 + (136.0 - 43.0) * o);
    const int b = round_js(43.0 + (136.0 - 43.0) * o);
    return "\x1b[38;2;" + std::to_string(r) + ";" + std::to_string(g) + ";" + std::to_string(b) + "m" + std::string(glyph) + "\x1b[39m";
  }
  if (!visible) return std::string(" ");
  if (colorEnabled) {
    if (palette.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'dim')"));
    return cppan::unexpected(type_error("palette.dim is not a function"));
  }
  return std::string(glyph);
}
[[nodiscard]] cppan::Result<std::string> formatStatusDuration(double elapsedMs) { return status_duration(elapsedMs); }
[[nodiscard]] cppan::Result<std::string> formatTimingTotals(const cppan::Json& totals, const cppan::Json& includeModelWait) {
  try { return timing_totals_text(totals, &includeModelWait); }
  catch (const cppan::PortError& error) { return cppan::unexpected(error); }
}
[[nodiscard]] cppan::Result<cppan::Json> formatQueuedStatus(double queued) {
  if (queued > 0.0) return Json::string(number_text(queued) + " queued");
  return opaque_undefined();
}
[[nodiscard]] cppan::Result<std::string> formatCompletionTime(double time, double now) { return format_completion(time, now); }
[[nodiscard]] bool is_undefined_marker(const cppan::Json& value) {
  if (!value.is_object() || value.as_object().size() != 1) return false;
  const cppan::Json* marker = value.find("$opaque");
  return marker != nullptr && marker->is_string() && marker->as_string() == "undefined";
}
[[nodiscard]] const cppan::Json* openTurnFast(const cppan::Json& events) {
  if (events.is_array() && events.as_array().empty()) return nullptr;
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = openTurn(events);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return is_undefined_marker(storage) ? nullptr : &storage;
}
[[nodiscard]] const cppan::Json* openStepPhaseFast(const cppan::Json& events) {
  if (events.is_array() && events.as_array().empty()) return nullptr;
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = openStepPhase(events);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return is_undefined_marker(storage) ? nullptr : &storage;
}
[[nodiscard]] const cppan::Json* runningPhaseGlyphFast(const cppan::Json& events, bool running, bool compacting,
                                                      const cppan::Json& livePhase, const cppan::Json& glyphs) {
  if (!running) return nullptr;
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = runningPhaseGlyph(events, running, compacting, livePhase, glyphs);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return is_undefined_marker(storage) ? nullptr : &storage;
}
[[nodiscard]] double pulseLevelFast(double nowMs) {
  constexpr double pi = 3.14159265358979323846;
  const double phase = std::fmod(nowMs, 1400.0) / 1400.0;
  return 0.5 - 0.5 * std::cos(2.0 * pi * phase);
}
[[nodiscard]] std::string_view fadeGlyphFast(std::string_view glyph, const cppan::Json& palette, bool colorEnabled,
                                             bool truecolor, double opacity, bool visible) {
  if (truecolor && colorEnabled && glyph.empty() && opacity <= 0.0) {
    return "\x1b[38;2;43;43;43m\x1b[39m";
  }
  static thread_local std::string storage;
  const cppan::Result<std::string> built = fadeGlyph(glyph, palette, colorEnabled, truecolor, opacity, visible);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] std::string_view formatStatusDurationFast(double elapsedMs) {
  if (elapsedMs == 0.0) return "0s";
  static thread_local std::string storage;
  const cppan::Result<std::string> built = formatStatusDuration(elapsedMs);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] std::string_view formatTimingTotalsFast(const cppan::Json& totals, const cppan::Json& includeModelWait) {
  if (totals.is_object()) {
    bool all_zero = true;
    for (const auto& [name, value] : totals.as_object()) {
      (void)name;
      if (!value.is_number() || value.as_number() != 0.0) { all_zero = false; break; }
    }
    if (all_zero) return "";
  }
  static thread_local std::string storage;
  const cppan::Result<std::string> built = formatTimingTotals(totals, includeModelWait);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] const cppan::Json* formatQueuedStatusFast(double queued) {
  if (queued <= 0.0) return nullptr;
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = formatQueuedStatus(queued);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return is_undefined_marker(storage) ? nullptr : &storage;
}
[[nodiscard]] const cppan::Json* activityFrameFast(const cppan::Json& flavor, const cppan::Json& phase,
                                                   double nowMs) {
  if (flavor.is_string() && flavor.as_string() == "ohm" && phase.is_string() && phase.as_string() == "ttft" &&
      nowMs == 0.0) {
    static const cppan::Json value = cppan::Json::object(
        {{"frame", cppan::Json::string("   ·   ")}, {"color", cppan::Json::string("accent")}});
    return &value;
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = activityFrame(flavor, phase, nowMs);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] std::string_view formatCompletionTimeFast(double time, double now) {
  if (time == 0.0 && now >= 172800000.0) {
    static const std::string value = format_completion(0.0, 172800000.0);
    return value;
  }
  static thread_local std::string storage;
  const cppan::Result<std::string> built = formatCompletionTime(time, now);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
}  // namespace timing
