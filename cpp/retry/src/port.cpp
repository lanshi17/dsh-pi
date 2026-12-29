// Port of src.terminal.chat.session.retry (ts) as a C++20 module implementation unit; targets C++23.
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
module retry;
namespace retry {
namespace {
using cppan::Json;
[[nodiscard]] const Json* field(const Json* value, std::string_view name) {
  return value != nullptr && value->is_object() ? value->find(name) : nullptr;
}
[[nodiscard]] bool truthy(const Json* value) {
  if (value == nullptr || value->is_null()) return false;
  if (value->is_bool()) return value->as_bool();
  if (value->is_number()) return value->as_number() != 0.0;
  if (value->is_string()) return !value->as_string().empty();
  return true;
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
  if (value->is_object()) return "[object Object]";
  return "undefined";
}
[[nodiscard]] std::string trim_ascii(std::string_view text) {
  std::size_t begin = 0, end = text.size();
  auto is_space = [](char ch) { return ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' || ch == '\f' || ch == '\v'; };
  while (begin < end && is_space(text[begin])) ++begin;
  while (end > begin && is_space(text[end - 1])) --end;
  return std::string(text.substr(begin, end - begin));
}
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
[[nodiscard]] Json refused(std::string reason) {
  return Json::object({{"kind", Json::string("refused")}, {"reason", Json::string(std::move(reason))}});
}
[[nodiscard]] std::string refusal_for(std::string_view kind) {
  if (kind == "completed") return "The last turn completed; edit and resend the prompt if you want another pass.";
  if (kind == "aborted") return "The last turn was cancelled; send the prompt again to continue.";
  if (kind == "max-tokens") return "The last turn stopped at its output-token limit; edit and resend the prompt.";
  if (kind == "blocked") return "The last turn was blocked before it started; retrying it would be blocked again.";
  return "The last turn ended as \"" + std::string(kind) + "\"; there is no failed turn to retry.";
}
[[nodiscard]] bool retryable_kind(const Json* kind) {
  return kind != nullptr && kind->is_string() &&
         (kind->as_string() == "error" || kind->as_string() == "interrupted");
}
[[nodiscard]] const Json* claimed_prompt(const Json::Array& events, std::size_t claim) {
  double slot = 0;
  for (std::ptrdiff_t index = static_cast<std::ptrdiff_t>(claim) - 1; index >= 0; --index) {
    const Json& event = events[static_cast<std::size_t>(index)];
    if (!event.is_object()) continue;
    const Json* type = event.find("type");
    if (type == nullptr || !type->is_string() || type->as_string() != "agent/inbox/spliced") continue;
    const Json* data = event.find("data");
    const Json* target = field(data, "target");
    if (target == nullptr || !target->is_string() || target->as_string() != "next-turn") continue;
    const Json* start_field = field(data, "start");
    const double start = start_field != nullptr && start_field->is_number() ? start_field->as_number() : 0.0;
    const Json* removed_field = field(data, "removedCount");
    const double removed = removed_field != nullptr && removed_field->is_number() ? removed_field->as_number() : 0.0;
    const Json* inserted = field(data, "inserted");
    const double inserted_len = inserted != nullptr && inserted->is_array()
                                   ? static_cast<double>(inserted->as_array().size()) : 0.0;
    if (slot < start) continue;
    if (slot < start + inserted_len) {
      return &inserted->as_array()[static_cast<std::size_t>(slot - start)];
    }
    slot += removed - inserted_len;
  }
  return nullptr;
}
[[nodiscard]] bool same_id(const Json* left, const Json* right) {
  if (left == nullptr || right == nullptr) return left == right;
  if (left->is_string() && right->is_string()) return left->as_string() == right->as_string();
  if (left->is_number() && right->is_number()) return left->as_number() == right->as_number();
  if (left->is_null() || right->is_null()) return left->is_null() && right->is_null();
  return false;
}
[[nodiscard]] std::string skill_name(std::string_view text) {
  if (!text.starts_with("/skill:")) return "";
  const std::string_view rest = text.substr(7);
  for (std::size_t index = 0; index < rest.size(); ++index) {
    const char ch = rest[index];
    if (ch == '[' || ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' || ch == '\f' || ch == '\v') {
      return std::string(rest.substr(0, index));
    }
  }
  return std::string(rest);
}
[[nodiscard]] bool belongs_to_prompt(const Json& prompt, const Json& context) {
  const Json* source = field(&context, "source");
  const Json* kind = field(source, "kind");
  if (kind == nullptr || !kind->is_string()) return false;
  const std::string source_kind = kind->as_string();
  const Json* prompt_content = field(&prompt, "content");
  if (source_kind == "session-reference") {
    const Json* references = field(source, "references");
    if (references == nullptr || !references->is_array() || references->as_array().empty()) return false;
    if (prompt_content == nullptr || !prompt_content->is_array()) return false;
    for (const Json& reference : references->as_array()) {
      const std::string label = js_string(field(&reference, "label"));
      const std::string needle = "@" + label;
      bool found = false;
      for (const Json& block : prompt_content->as_array()) {
        if (!block.is_object()) continue;
        const Json* type = block.find("type");
        const Json* text = block.find("text");
        if (type != nullptr && type->is_string() && type->as_string() == "text" &&
            text != nullptr && text->is_string() && text->as_string().find(needle) != std::string::npos) {
          found = true;
          break;
        }
      }
      if (!found) return false;
    }
    return true;
  }
  if (source_kind != "skill-invocation") return false;
  if (prompt_content == nullptr || !prompt_content->is_array() || prompt_content->as_array().empty()) return false;
  const Json& first = prompt_content->as_array()[0];
  if (!first.is_object()) return false;
  const Json* type = first.find("type");
  const Json* text = first.find("text");
  if (type == nullptr || !type->is_string() || type->as_string() != "text" ||
      text == nullptr || !text->is_string() || !text->as_string().starts_with("/skill:")) return false;
  const Json* name = field(source, "name");
  return name != nullptr && name->is_string() && skill_name(text->as_string()) == name->as_string();
}
[[nodiscard]] bool prompt_has_content(const Json& prompt) {
  const Json* content = field(&prompt, "content");
  if (content == nullptr || !content->is_array()) return false;
  for (const Json& block : content->as_array()) {
    if (!block.is_object()) return true;
    const Json* type = block.find("type");
    if (type == nullptr || !type->is_string() || type->as_string() != "text") return true;
    const Json* text = block.find("text");
    if (text != nullptr && text->is_string() && !trim_ascii(text->as_string()).empty()) return true;
  }
  return false;
}
[[nodiscard]] std::string_view js_string_view(const Json* value, std::string& storage) {
  if (value == nullptr) return "undefined";
  if (value->is_string()) return value->as_string();
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  storage = js_string(value);
  return storage;
}
[[nodiscard]] RetryResultFast opening_input_fast(const Json::Array& events, std::size_t start, std::size_t end,
                                                  double turn, bool had_tool_calls) {
  const Json* prompt = nullptr;
  bool has_attached = false;
  const Json* attached_content = nullptr;
  const Json* attached_source = nullptr;
  const Json* claimed = nullptr;
  bool claimed_steering = false;
  for (std::size_t index = start + 1; index < end; ++index) {
    const Json& event = events[index];
    if (!event.is_object()) continue;
    const Json* op = event.find("surfaceOp");
    if (op != nullptr && (op->is_null() || op->is_object() || op->is_array())) continue;
    const Json* type = event.find("type");
    const std::string kind = type != nullptr && type->is_string() ? type->as_string() : "";
    if (kind == "agent/inbox/spliced") {
      const Json* data = event.find("data");
      const Json* removed = field(data, "removedCount");
      const Json* outcome = field(data, "outcome");
      if (truthy(removed) && !truthy(outcome)) {
        const Json* target = field(data, "target");
        if (target != nullptr && target->is_string() && target->as_string() == "next-step") {
          claimed_steering = true;
        } else {
          claimed = claimed_prompt(events, index);
        }
      }
    }
    if (kind == "step/start") {
      const Json* data = event.find("data");
      const Json* data_turn = field(data, "turn");
      const Json* data_step = field(data, "step");
      const bool turn_same = data_turn != nullptr && data_turn->is_number() && data_turn->as_number() == turn;
      const bool step_one = data_step != nullptr && data_step->is_number() && data_step->as_number() == 1.0;
      if (!turn_same || !step_one) break;
    }
    if (kind == "step/end" || kind == "request/header" || kind == "assistant/message" ||
        kind == "assistant/attempt" || kind == "tool/call" || kind == "tool/result") break;
    if (kind != "user/message") continue;
    const Json* data = event.find("data");
    const Json* source = field(data, "source");
    const Json* source_kind = field(source, "kind");
    if (source_kind != nullptr && source_kind->is_string() && source_kind->as_string() == "user") {
      if (prompt != nullptr) break;
      if (claimed != nullptr && !same_id(field(data, "id"), field(claimed, "id"))) continue;
      if (claimed_steering && claimed == nullptr) break;
      prompt = data;
    } else if (prompt != nullptr && belongs_to_prompt(*prompt, *data)) {
      has_attached = true;
      attached_content = field(data, "content");
      attached_source = field(data, "source");
      break;
    }
  }
  if (prompt == nullptr || !prompt_has_content(*prompt)) {
    return RetryResultFast{false, RetryReason::NoPrompt, {}, nullptr, 0.0, false, nullptr, nullptr, false};
  }
  return RetryResultFast{true, RetryReason::None, {}, field(prompt, "content"), turn, has_attached,
                         attached_content, attached_source, had_tool_calls};
}
}  // namespace
[[nodiscard]] RetryResultFast retryablePromptFast(const cppan::Json& events) {
  static thread_local std::string reason_buffer;
  if (events.is_null()) throw type_error("Cannot read properties of null (reading 'length')");
  if (!events.is_array()) return RetryResultFast{false, RetryReason::NoFinished, {}, nullptr, 0.0, false, nullptr, nullptr, false};
  const Json::Array& list = events.as_array();
  long long end = -1;
  double turn = 0;
  bool had_tool_calls = false;
  for (long long index = static_cast<long long>(list.size()) - 1; index >= 0; --index) {
    const Json& event = list[static_cast<std::size_t>(index)];
    if (!event.is_object()) continue;
    const Json* type = event.find("type");
    const std::string kind = type != nullptr && type->is_string() ? type->as_string() : "";
    if (kind == "turn/end") {
      if (end != -1) break;
      const Json* data = event.find("data");
      const Json* reason = field(data, "reason");
      const Json* reason_kind = field(reason, "kind");
      if (!retryable_kind(reason_kind)) {
        RetryReason code = RetryReason::OtherKind;
        std::string_view label;
        if (reason_kind != nullptr && reason_kind->is_string()) label = reason_kind->as_string();
        else label = js_string_view(reason_kind, reason_buffer);
        if (label == "completed") code = RetryReason::Completed;
        else if (label == "aborted") code = RetryReason::Aborted;
        else if (label == "max-tokens") code = RetryReason::MaxTokens;
        else if (label == "blocked") code = RetryReason::Blocked;
        return RetryResultFast{false, code, label, nullptr, 0.0, false, nullptr, nullptr, false};
      }
      end = index;
      const Json* turn_field = field(data, "turn");
      turn = turn_field != nullptr && turn_field->is_number() ? turn_field->as_number() : 0.0;
    } else if (kind == "turn/start") {
      if (end == -1) return RetryResultFast{false, RetryReason::OpenTurn, {}, nullptr, 0.0, false, nullptr, nullptr, false};
      const Json* data = event.find("data");
      const Json* turn_field = field(data, "turn");
      const bool same = turn_field != nullptr && turn_field->is_number() && turn_field->as_number() == turn;
      if (!same) return RetryResultFast{false, RetryReason::Mismatched, {}, nullptr, 0.0, false, nullptr, nullptr, false};
      return opening_input_fast(list, static_cast<std::size_t>(index), static_cast<std::size_t>(end), turn, had_tool_calls);
    } else if (kind == "tool/call") {
      const Json* data = event.find("data");
      const Json* call_turn = field(data, "turn");
      if (call_turn != nullptr && call_turn->is_number() && call_turn->as_number() == turn) {
        had_tool_calls = true;
      }
    }
  }
  return RetryResultFast{false, end == -1 ? RetryReason::NoFinished : RetryReason::NoStart, {}, nullptr, 0.0, false, nullptr, nullptr, false};
}
[[nodiscard]] cppan::Result<cppan::Json> retryablePrompt(const cppan::Json& events) {
  try {
    const RetryResultFast result = retryablePromptFast(events);
    if (result.ready) {
      Json::Object ready;
      ready.emplace_back("kind", Json::string("ready"));
      ready.emplace_back("content", result.content != nullptr ? *result.content : Json::array());
      ready.emplace_back("turn", Json::real(result.turn));
      if (result.has_attached_context) {
        Json::Object context;
        context.emplace_back("role", Json::string("user"));
        context.emplace_back("content", result.attached_content != nullptr ? *result.attached_content : Json::array());
        context.emplace_back("source", result.attached_source != nullptr ? *result.attached_source : Json::object());
        context.emplace_back("id", Json::string("00000000-0000-0000-0000-000000000000"));
        ready.emplace_back("attachedContext", Json::object(std::move(context)));
      }
      if (result.had_tool_calls) ready.emplace_back("hadToolCalls", Json::boolean(true));
      return Json::object(std::move(ready));
    }
    std::string reason;
    switch (result.reason) {
      case RetryReason::NoFinished: reason = "No finished turn to retry yet."; break;
      case RetryReason::OpenTurn: reason = "No finished turn to retry yet. The last turn is still open."; break;
      case RetryReason::Mismatched: reason = "The last turn has mismatched start and end records."; break;
      case RetryReason::NoPrompt: reason = "The failed turn has no user prompt to retry."; break;
      case RetryReason::NoStart: reason = "The failed turn has no recorded start."; break;
      case RetryReason::Completed:
      case RetryReason::Aborted:
      case RetryReason::MaxTokens:
      case RetryReason::Blocked:
      case RetryReason::OtherKind:
        reason = refusal_for(result.reason_kind);
        break;
      default: reason = "No finished turn to retry yet."; break;
    }
    return Json::object({{"kind", Json::string("refused")}, {"reason", Json::string(std::move(reason))}});
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
}  // namespace retry
