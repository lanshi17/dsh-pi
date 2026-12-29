// Port of src.app.sdk (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <string>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module sdk;

namespace sdk {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError protocol_error(std::string message) {
  return cppan::PortError{"SdkProtocolError", std::move(message)};
}
[[nodiscard]] bool is_record(const Json& value) { return value.is_object(); }

void validated_turn_end_reason(const Json& value) {
  if (!is_record(value)) {
    throw protocol_error("turn/end carried no reason envelope: " + cppan::dump(value));
  }
  const Json* kind = value.find("kind");
  if (kind == nullptr || !kind->is_string()) {
    throw protocol_error("turn/end carried no reason envelope: " + cppan::dump(value));
  }
  if (kind->as_string() != "aborted") return;
  const Json* reason = value.find("reason");
  if (reason == nullptr || !is_record(*reason)) {
    throw protocol_error("turn/end carried a malformed aborted reason: " + cppan::dump(value));
  }
  const Json* reason_kind = reason->find("kind");
  if (reason_kind == nullptr || !reason_kind->is_string()) {
    throw protocol_error("turn/end carried a malformed aborted reason: " + cppan::dump(value));
  }
  const std::string rk = reason_kind->as_string();
  if (rk == "user" || rk == "parent" || rk == "disposed" || rk == "legacy") return;
  if (rk == "hook") {
    const Json* hook_reason = reason->find("reason");
    if (hook_reason == nullptr || !hook_reason->is_string()) {
      throw protocol_error("turn/end carried a malformed hook abort reason: " + cppan::dump(value));
    }
    return;
  }
  throw protocol_error("turn/end carried an unknown abort reason: " + cppan::dump(value));
}
}  // namespace

[[nodiscard]] const cppan::Json* validatedSessionEventFast(const cppan::Json& value) {
  const Json* type = value.is_object() ? value.find("type") : nullptr;
  if (!is_record(value) || type == nullptr || !type->is_string()) {
    throw protocol_error("session.event carried no event envelope: " + cppan::dump(value));
  }
  const std::string type_text = type->as_string();
  if (type_text == "assistant/message") {
    const Json* data = value.find("data");
    const Json* message = data != nullptr && is_record(*data) ? data->find("message") : nullptr;
    const Json* content = message != nullptr && is_record(*message) ? message->find("content") : nullptr;
    bool ok = content != nullptr && content->is_array();
    if (ok) {
      for (const Json& block : content->as_array()) {
        const Json* block_type = block.is_object() ? block.find("type") : nullptr;
        if (block_type == nullptr || !block_type->is_string()) { ok = false; break; }
      }
    }
    if (!ok) throw protocol_error("assistant/message event carried malformed content: " + cppan::dump(value));
  }
  if (type_text == "turn/end") {
    const Json* data = value.find("data");
    if (data == nullptr || !is_record(*data)) {
      throw protocol_error("turn/end event carried malformed data: " + cppan::dump(value));
    }
    const Json* reason = data->find("reason");
    validated_turn_end_reason(reason != nullptr ? *reason : Json());
  }
  return &value;
}
[[nodiscard]] cppan::Result<cppan::Json> validatedSessionEvent(const cppan::Json& value) {
  try {
    return *validatedSessionEventFast(value);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
}  // namespace sdk
