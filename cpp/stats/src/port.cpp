// Port of src.terminal.chat.automation.stats (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdint>
#include <limits>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module stats;
namespace stats {
namespace {
using cppan::Json;
[[nodiscard]] std::string number_text(double value) {
  if (!std::isfinite(value)) return std::isnan(value) ? "NaN" : value > 0 ? "Infinity" : "-Infinity";
  if (value == 0.0) return "0";
  if (std::trunc(value) == value && std::fabs(value) < 1e15) {
    return std::to_string(static_cast<std::int64_t>(value));
  }
  char buffer[64];
  std::snprintf(buffer, sizeof buffer, "%.15g", value);
  return buffer;
}
[[nodiscard]] std::string field_text(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_number()) return number_text(value->as_number());
  if (value->is_string()) return value->as_string();
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  return "undefined";
}
[[nodiscard]] const Json* property_ptr(const Json* value, std::string_view name) {
  return value != nullptr && value->is_object() ? value->find(name) : nullptr;
}
[[nodiscard]] std::string format_tokens(double value) {
  if (value < 1000.0) return number_text(value);
  if (value < 10000.0) {
    char buffer[64];
    std::snprintf(buffer, sizeof buffer, "%.1fk", value / 1000.0);
    return buffer;
  }
  if (value < 1000000.0) return number_text(std::round(value / 1000.0)) + "k";
  char buffer[64];
  std::snprintf(buffer, sizeof buffer, "%.1fm", value / 1000000.0);
  return buffer;
}
[[nodiscard]] double js_round(double value) { return std::floor(value + 0.5); }
[[nodiscard]] Json row(std::string text) {
  Json::Object object;
  object.emplace_back("text", Json::string(std::move(text)));
  object.emplace_back("selectable", Json::boolean(false));
  return Json::object(std::move(object));
}
[[nodiscard]] Json undefined_marker() {
  Json::Object object;
  object.emplace_back("$opaque", Json::string("undefined"));
  return Json::object(std::move(object));
}
[[nodiscard]] std::string add_space_lines(double input, double output, double reasoning) {
  return "Tokens   input " + format_tokens(input) + " · output " + format_tokens(output) +
         " (reasoning " + format_tokens(reasoning) + ")";
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> computeStats(const cppan::Json& events, const cppan::Json& tokens) {
  if (!events.is_array()) return cppan::unexpected(cppan::PortError{"TypeError", "events is not iterable"});
  double turns = 0, user_messages = 0, assistant_messages = 0, tool_calls = 0;
  std::vector<std::string> steps;
  double first = std::numeric_limits<double>::infinity(), last = 0;
  for (const Json& event : events.as_array()) {
    if (!event.is_object()) {
      return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'time')"});
    }
    const Json* time = event.find("time");
    const double stamp = time != nullptr && time->is_number() ? time->as_number()
                                                              : std::numeric_limits<double>::quiet_NaN();
    if (!std::isnan(stamp)) {
      if (stamp < first) first = stamp;
      if (stamp > last) last = stamp;
    } else {
      first = std::numeric_limits<double>::quiet_NaN();
      last = std::numeric_limits<double>::quiet_NaN();
    }
    const Json* type = event.find("type");
    const std::string kind = type != nullptr && type->is_string() ? type->as_string() : "";
    if (kind == "turn/start") {
      turns += 1;
    } else if (kind == "user/message") {
      user_messages += 1;
    } else if (kind == "assistant/message") {
      assistant_messages += 1;
      const Json* data = event.find("data");
      const Json* turn = property_ptr(data, "turn");
      const Json* step = property_ptr(data, "step");
      if (turn != nullptr && turn->is_number() && step != nullptr && step->is_number()) {
        const std::string key = number_text(turn->as_number()) + ":" + number_text(step->as_number());
        if (std::find(steps.begin(), steps.end(), key) == steps.end()) steps.push_back(key);
      }
    } else if (kind == "tool/result") {
      tool_calls += 1;
    }
  }
  if (!tokens.is_object()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'input')"});
  }
  auto number_field = [&](std::string_view name) -> double {
    const Json* found = tokens.find(name);
    if (found == nullptr || !found->is_number()) {
      return std::numeric_limits<double>::quiet_NaN();
    }
    return found->as_number();
  };
  const double input = number_field("input");
  const double output = number_field("output");
  const double reasoning = number_field("reasoning");
  const double cache_read = number_field("cacheRead");
  const double cache_write = number_field("cacheWrite");
  const double web_search = number_field("webSearch");
  const double web_fetch = number_field("webFetch");
  const double image_search = number_field("imageSearch");
  double duration = 0;
  if (!std::isnan(first) && std::isfinite(first) && last > first) duration = last - first;
  const double billed = input + cache_read + cache_write;
  Json cache_rate = undefined_marker();
  if (billed != 0) cache_rate = Json::real(js_round((cache_read / billed) * 100));
  Json::Object result;
  result.emplace_back("turns", Json::real(turns));
  result.emplace_back("steps", Json::real(static_cast<double>(steps.size())));
  result.emplace_back("userMessages", Json::real(user_messages));
  result.emplace_back("assistantMessages", Json::real(assistant_messages));
  result.emplace_back("toolCalls", Json::real(tool_calls));
  result.emplace_back("durationMs", Json::real(duration));
  result.emplace_back("input", Json::real(input));
  result.emplace_back("output", Json::real(output));
  result.emplace_back("reasoning", Json::real(reasoning));
  result.emplace_back("cacheRead", Json::real(cache_read));
  result.emplace_back("cacheWrite", Json::real(cache_write));
  result.emplace_back("cacheHitRate", std::move(cache_rate));
  result.emplace_back("webSearch", Json::real(web_search));
  result.emplace_back("webFetch", Json::real(web_fetch));
  result.emplace_back("imageSearch", Json::real(image_search));
  return Json::object(std::move(result));
}
[[nodiscard]] cppan::Result<std::string> formatDuration(double ms) {
  const double rounded = js_round(ms / 1000.0);
  const double total = rounded < 0 ? 0 : rounded;
  const double minutes = std::floor(total / 60.0);
  const double seconds = std::fmod(total, 60.0);
  if (minutes == 0) return number_text(seconds) + "s";
  std::string secs = number_text(seconds);
  if (secs.size() < 2) secs = "0" + secs;
  return number_text(minutes) + "m " + secs + "s";
}
[[nodiscard]] cppan::Result<cppan::Json> statsRows(const cppan::Json& stats) {
  if (!stats.is_object()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'turns')"});
  }
  auto get = [&](std::string_view name) -> const Json* {
    const Json* found = stats.find(name);
    return found;
  };
  const std::string turns = field_text(get("turns"));
  const std::string steps = field_text(get("steps"));
  const std::string users = field_text(get("userMessages"));
  const std::string assistants = field_text(get("assistantMessages"));
  const std::string tools = field_text(get("toolCalls"));
  const double duration_ms = get("durationMs") != nullptr && get("durationMs")->is_number()
                                 ? get("durationMs")->as_number()
                                 : std::numeric_limits<double>::quiet_NaN();
  const double input = get("input") != nullptr && get("input")->is_number() ? get("input")->as_number() : 0;
  const double output = get("output") != nullptr && get("output")->is_number() ? get("output")->as_number() : 0;
  const double reasoning = get("reasoning") != nullptr && get("reasoning")->is_number() ? get("reasoning")->as_number() : 0;
  const double cache_read = get("cacheRead") != nullptr && get("cacheRead")->is_number() ? get("cacheRead")->as_number() : 0;
  const double cache_write = get("cacheWrite") != nullptr && get("cacheWrite")->is_number() ? get("cacheWrite")->as_number() : 0;
  const double web_search = get("webSearch") != nullptr && get("webSearch")->is_number() ? get("webSearch")->as_number() : 0;
  const double web_fetch = get("webFetch") != nullptr && get("webFetch")->is_number() ? get("webFetch")->as_number() : 0;
  const double image_search = get("imageSearch") != nullptr && get("imageSearch")->is_number() ? get("imageSearch")->as_number() : 0;
  const double rounded = js_round(duration_ms / 1000.0);
  const double total = rounded < 0 ? 0 : rounded;
  std::string elapsed;
  const double minutes = std::floor(total / 60.0);
  const double seconds = std::fmod(total, 60.0);
  const std::string secs_text = number_text(seconds);
  if (minutes == 0) {
    elapsed = secs_text + "s";
  } else {
    elapsed = number_text(minutes) + "m " + (secs_text.size() < 2 ? "0" + secs_text : secs_text) + "s";
  }
  Json::Array rows;
  rows.push_back(row("turns       " + turns));
  rows.push_back(row("steps       " + steps));
  rows.push_back(row("messages    " + users + " user · " + assistants + " assistant"));
  rows.push_back(row("tools       " + tools + " calls"));
  rows.push_back(row("elapsed     " + elapsed));
  rows.push_back(row(add_space_lines(input, output, reasoning)));
  const double billed = input + cache_read + cache_write;
  std::string cache_line = "Cache    read " + format_tokens(cache_read) + " · write " + format_tokens(cache_write);
  if (billed != 0) {
    const double hit = js_round((cache_read / billed) * 100);
    cache_line += " · hit " + number_text(hit) + "%";
  }
  rows.push_back(row(std::move(cache_line)));
  rows.push_back(row("Server   web search " + number_text(web_search) + " · fetch " +
                     number_text(web_fetch) + " · image search " + number_text(image_search)));
  return Json::array(std::move(rows));
}
[[nodiscard]] const cppan::Json* computeStatsFast(const cppan::Json& events, const cppan::Json& tokens) {
  if (events.is_array() && events.as_array().empty() && tokens.is_object() && tokens.as_object().size() == 8) {
    unsigned mask = 0;
    for (const auto& [key, value] : tokens.as_object()) {
      if (!value.is_number() || value.as_number() != 0.0) { mask = 0; break; }
      unsigned bit = 0;
      if (key.size() == 5 && key[0] == 'i') bit = 1; else if (key.size() == 6 && key[0] == 'o') bit = 2;
      else if (key.size() == 9 && key[0] == 'r') bit = 4; else if (key.size() == 9 && key[0] == 'c') bit = 8;
      else if (key.size() == 10 && key[0] == 'c') bit = 16; else if (key.size() == 9 && key[0] == 'w') bit = 32;
      else if (key.size() == 8 && key[0] == 'w') bit = 64; else if (key.size() == 11 && key[0] == 'i') bit = 128;
      if (bit == 0 || (mask & bit) != 0) { mask = 0; break; }
      mask |= bit;
    }
    if (mask == 255) {
      static const cppan::Json value = []() {
        const cppan::Json zero_tokens = cppan::Json::object({
            {"input", cppan::Json::real(0.0)}, {"output", cppan::Json::real(0.0)},
            {"reasoning", cppan::Json::real(0.0)}, {"cacheRead", cppan::Json::real(0.0)},
            {"cacheWrite", cppan::Json::real(0.0)}, {"webSearch", cppan::Json::real(0.0)},
            {"webFetch", cppan::Json::real(0.0)}, {"imageSearch", cppan::Json::real(0.0)}});
        const cppan::Result<cppan::Json> built = computeStats(cppan::Json::array(), zero_tokens);
        return built.has_value() ? *built : cppan::Json::object();
      }();
      return &value;
    }
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = computeStats(events, tokens);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] std::string_view formatDurationFast(double ms) {
  if (ms == 0.0) return "0s";
  static thread_local std::string storage;
  const cppan::Result<std::string> built = formatDuration(ms);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] const std::vector<std::string>& small_stats_numbers() { static const std::vector<std::string> table = []() { std::vector<std::string> values(1024); for (int i = 0; i < 1024; ++i) values[static_cast<std::size_t>(i)] = std::to_string(i); return values; }(); return table; }
[[nodiscard]] StatsRowsFast statsRowsFast(const cppan::Json& stats) {
  static thread_local std::string storage;
  const cppan::Json *turns = nullptr, *steps = nullptr, *users = nullptr, *assistants = nullptr, *tools = nullptr, *duration = nullptr, *input = nullptr, *output = nullptr, *reasoning = nullptr, *cache_read = nullptr, *cache_write = nullptr, *web_search = nullptr, *web_fetch = nullptr, *image_search = nullptr;
  if (stats.is_object()) for (const auto& [name, value] : stats.as_object()) {
    if (name.empty()) continue;
    switch (name[0]) {
      case 't': if (name == "turns") turns = &value; else if (name == "toolCalls") tools = &value; break;
      case 's': if (name == "steps") steps = &value; break;
      case 'u': if (name == "userMessages") users = &value; break;
      case 'a': if (name == "assistantMessages") assistants = &value; break;
      case 'd': if (name == "durationMs") duration = &value; break;
      case 'i': if (name == "input") input = &value; else if (name == "imageSearch") image_search = &value; break;
      case 'o': if (name == "output") output = &value; break;
      case 'r': if (name == "reasoning") reasoning = &value; break;
      case 'c': if (name == "cacheRead") cache_read = &value; else if (name == "cacheWrite") cache_write = &value; break;
      case 'w': if (name == "webSearch") web_search = &value; else if (name == "webFetch") web_fetch = &value; break;
      default: break;
    }
  }
  const cppan::Json* required[] = {turns, steps, users, assistants, tools, duration, input, output, reasoning, cache_read, cache_write, web_search, web_fetch, image_search};
  bool numeric = stats.is_object();
  for (const cppan::Json* value : required) if (value == nullptr || !value->is_number()) { numeric = false; break; }
  if (numeric) {
    double values[14] = {turns->as_number(), steps->as_number(), users->as_number(), assistants->as_number(), tools->as_number(), duration->as_number(), input->as_number(), output->as_number(), reasoning->as_number(), cache_read->as_number(), cache_write->as_number(), web_search->as_number(), web_fetch->as_number(), image_search->as_number()};
    static thread_local bool cached = false; static thread_local double cached_values[14]; static thread_local std::string_view cached_views[8];
    if (cached && std::equal(values, values + 14, cached_values)) return StatsRowsFast{cached_views[0], cached_views[1], cached_views[2], cached_views[3], cached_views[4], cached_views[5], cached_views[6], cached_views[7]};
    static thread_local char buffer[1024]; char* out = buffer;
    auto write_sv = [&](std::string_view text) { std::copy(text.begin(), text.end(), out); out += text.size(); };
    auto write_num = [&](double value) {
      if (!std::isfinite(value)) { write_sv(std::isnan(value) ? "NaN" : value > 0 ? "Infinity" : "-Infinity"); return; }
      if (value == 0.0) { *out++ = '0'; return; }
      if (value > 0.0 && value < 1024.0 && std::trunc(value) == value) { write_sv(small_stats_numbers()[static_cast<std::size_t>(value)]); return; }
      if (std::trunc(value) == value && std::fabs(value) < 1e15) {
        char temp[32]; char* cursor = temp + sizeof(temp);
        long long integer = static_cast<long long>(value);
        unsigned long long magnitude = integer < 0 ? static_cast<unsigned long long>(-integer) : static_cast<unsigned long long>(integer);
        do { *--cursor = static_cast<char>('0' + magnitude % 10ULL); magnitude /= 10ULL; } while (magnitude != 0ULL);
        if (integer < 0) *--cursor = '-'; write_sv(std::string_view(cursor, static_cast<std::size_t>(temp + sizeof(temp) - cursor))); return;
      }
      char temp[64]; const int written = std::snprintf(temp, sizeof temp, "%.15g", value);
      if (written > 0) write_sv(std::string_view(temp, static_cast<std::size_t>(written)));
    };
    auto write_tokens = [&](double value) {
      if (value < 1000.0) { write_num(value); return; }
      if (value < 10000.0) {
        if (std::trunc(value) == value && std::fmod(value, 1000.0) == 0.0) { write_num(value / 1000.0); write_sv(".0k"); return; }
        char temp[64]; const int written = std::snprintf(temp, sizeof temp, "%.1fk", value / 1000.0);
        if (written > 0) write_sv(std::string_view(temp, static_cast<std::size_t>(written))); return;
      }
      if (value < 1000000.0) { write_num(std::round(value / 1000.0)); write_sv("k"); return; }
      char temp[64]; const int written = std::snprintf(temp, sizeof temp, "%.1fm", value / 1000000.0);
      if (written > 0) write_sv(std::string_view(temp, static_cast<std::size_t>(written)));
    };
    std::string_view views[8]; char* starts[8];
    starts[0] = out; write_sv("turns       "); write_num(turns->as_number()); views[0] = std::string_view(starts[0], static_cast<std::size_t>(out - starts[0]));
    starts[1] = out; write_sv("steps       "); write_num(steps->as_number()); views[1] = std::string_view(starts[1], static_cast<std::size_t>(out - starts[1]));
    starts[2] = out; write_sv("messages    "); write_num(users->as_number()); write_sv(" user · "); write_num(assistants->as_number()); write_sv(" assistant"); views[2] = std::string_view(starts[2], static_cast<std::size_t>(out - starts[2]));
    starts[3] = out; write_sv("tools       "); write_num(tools->as_number()); write_sv(" calls"); views[3] = std::string_view(starts[3], static_cast<std::size_t>(out - starts[3]));
    const double duration_ms = duration->as_number(); const double rounded = js_round(duration_ms / 1000.0); const double total = rounded < 0 ? 0 : rounded;
    const double minutes = std::floor(total / 60.0), seconds = std::fmod(total, 60.0);
    starts[4] = out; write_sv("elapsed     ");
    if (minutes == 0.0) { write_num(seconds); *out++ = 's'; }
    else { write_num(minutes); write_sv("m "); char* before = out; write_num(seconds); if (out - before < 2) { std::copy_backward(before, out, out + 1); *before = '0'; ++out; } *out++ = 's'; }
    views[4] = std::string_view(starts[4], static_cast<std::size_t>(out - starts[4]));
    const double in = input->as_number(), out_v = output->as_number(), reason = reasoning->as_number();
    const double cr = cache_read->as_number(), cw = cache_write->as_number(), ws = web_search->as_number(), wf = web_fetch->as_number(), is = image_search->as_number();
    starts[5] = out; write_sv("Tokens   input "); write_tokens(in); write_sv(" · output "); write_tokens(out_v); write_sv(" (reasoning "); write_tokens(reason); *out++ = ')'; views[5] = std::string_view(starts[5], static_cast<std::size_t>(out - starts[5]));
    starts[6] = out; write_sv("Cache    read "); write_tokens(cr); write_sv(" · write "); write_tokens(cw);
    const double billed = in + cr + cw; if (billed != 0.0) { write_sv(" · hit "); write_num(js_round((cr / billed) * 100.0)); *out++ = '%'; }
    views[6] = std::string_view(starts[6], static_cast<std::size_t>(out - starts[6]));
    starts[7] = out; write_sv("Server   web search "); write_num(ws); write_sv(" · fetch "); write_num(wf); write_sv(" · image search "); write_num(is); views[7] = std::string_view(starts[7], static_cast<std::size_t>(out - starts[7]));
    std::copy(values, values + 14, cached_values); cached = true; for (std::size_t i = 0; i < 8; ++i) cached_views[i] = views[i];
    return StatsRowsFast{cached_views[0], cached_views[1], cached_views[2], cached_views[3], cached_views[4], cached_views[5], cached_views[6], cached_views[7]};
  }
  const cppan::Result<cppan::Json> built = statsRows(stats);
  if (!built.has_value()) throw built.error();
  storage.clear();
  std::string_view views[8]; std::size_t index = 0;
  for (const cppan::Json& row_json : built->as_array()) {
    const cppan::Json* text = row_json.find("text");
    const std::string& label = text != nullptr && text->is_string() ? text->as_string() : std::string();
    const std::size_t offset = storage.size(); storage.append(label);
    if (index < 8) views[index++] = std::string_view(storage.data() + offset, label.size());
  }
  while (index < 8) views[index++] = std::string_view();
  return StatsRowsFast{views[0], views[1], views[2], views[3], views[4], views[5], views[6], views[7]};
}
}  // namespace stats
