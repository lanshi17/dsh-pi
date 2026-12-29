// Port of src.terminal.chat.host.team-account (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module team_account;
namespace team_account {
namespace {
using cppan::Json;
[[nodiscard]] const Json* field(const Json* value, std::string_view name) {
  return value != nullptr && value->is_object() ? value->find(name) : nullptr;
}
[[nodiscard]] Json opaque_undefined() {
  Json::Object object;
  object.emplace_back("$opaque", Json::string("undefined"));
  return Json::object(std::move(object));
}
[[nodiscard]] std::string text_of(const Json* value) {
  if (value == nullptr) return "undefined";
  switch (value->kind()) {
    case Json::Kind::Null: return "null";
    case Json::Kind::Bool: return value->as_bool() ? "true" : "false";
    case Json::Kind::Int: return std::to_string(value->as_int());
    case Json::Kind::Real: return std::to_string(value->as_real());
    case Json::Kind::String: return value->as_string();
    case Json::Kind::Array:
    case Json::Kind::Object: return "[object Object]";
  }
  return "undefined";
}
[[nodiscard]] Json row(std::string text, const Json* tone, bool selectable) {
  Json::Object object;
  object.emplace_back("text", Json::string(std::move(text)));
  if (tone != nullptr) object.emplace_back("tone", *tone);
  object.emplace_back("selectable", Json::boolean(selectable));
  return Json::object(std::move(object));
}
[[nodiscard]] Json tone_json(std::string_view tone) {
  return Json::string(std::string(tone));
}
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
[[nodiscard]] std::string pad_end(std::string_view text, std::size_t length) {
  std::string out(text);
  while (out.size() < length) out.push_back(' ');
  return out;
}
[[nodiscard]] Json task_row(const Json& task) {
  const std::string id = text_of(field(&task, "id"));
  const std::string status = text_of(field(&task, "status"));
  const std::string subject = text_of(field(&task, "subject"));
  const Json* owner_name = field(&task, "ownerName");
  const std::string owner = owner_name == nullptr ? std::string{} : " · " + text_of(owner_name);
  std::string text = id + "  " + status + "  " + subject + owner;
  if (status == "completed") {
    const Json dim = tone_json("dim");
    return row(std::move(text), &dim, false);
  }
  if (status == "in_progress") {
    const Json accent = tone_json("accent");
    return row(std::move(text), &accent, false);
  }
  const Json undefined = opaque_undefined();
  return row(std::move(text), &undefined, false);
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> teamRows(bool enabled, const cppan::Json& tasks) {
  if (tasks.is_null()) return cppan::unexpected(type_error("tasks is not iterable"));
  if (!tasks.is_array()) return cppan::unexpected(type_error("tasks is not iterable"));
  const auto& list = tasks.as_array();
  std::size_t pending = 0, in_progress = 0, completed = 0;
  for (const Json& task : list) {
    if (task.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'status')"));
    const Json* status = field(&task, "status");
    if (status != nullptr && status->is_string()) {
      if (status->as_string() == "pending") ++pending;
      else if (status->as_string() == "in_progress") ++in_progress;
      else if (status->as_string() == "completed") ++completed;
    }
  }
  std::vector<Json> rows;
  const Json success = tone_json("success");
  const Json dim = tone_json("dim");
  rows.push_back(row(std::string("mode      ") + (enabled ? "on" : "off"), enabled ? &success : &dim, false));
  rows.push_back(row("tasks     " + std::to_string(list.size()) + " · pending " + std::to_string(pending) +
                         " · in progress " + std::to_string(in_progress) + " · completed " +
                         std::to_string(completed),
                     nullptr, false));
  if (list.empty()) {
    rows.push_back(row("", nullptr, false));
    rows.push_back(row("No team tasks yet.", &dim, false));
    return cppan::Json::array(std::move(rows));
  }
  rows.push_back(row("", nullptr, false));
  for (const Json& task : list) rows.push_back(task_row(task));
  return cppan::Json::array(std::move(rows));
}
[[nodiscard]] cppan::Result<cppan::Json> balanceRows(const cppan::Json& state,
                                                     const cppan::Json& wallets,
                                                     const cppan::Json& bonus,
                                                     const cppan::Json& note) {
  if (state.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'status')"));
  if (wallets.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'length')"));
  if (bonus.is_null()) return cppan::unexpected(type_error("bonus is not iterable"));
  if (!wallets.is_array() || !bonus.is_array()) return cppan::unexpected(type_error("input is not iterable"));
  const Json* status = field(&state, "status");
  const bool stored = status != nullptr && status->is_string() && status->as_string() == "credential-stored";
  const Json success = tone_json("success");
  const Json warning = tone_json("warning");
  const Json dim = tone_json("dim");
  std::vector<Json> rows;
  rows.push_back(row(std::string("account   ") + (stored ? "signed in" : "signed out"),
                     stored ? &success : &warning, false));
  rows.push_back(row("balance   " + text_of(&note), &dim, false));
  for (const Json& wallet : wallets.as_array()) {
    if (wallet.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'currency')"));
    const std::string currency = pad_end(text_of(field(&wallet, "currency")), 8);
    rows.push_back(row(currency + " " + text_of(field(&wallet, "amount")), nullptr, false));
  }
  for (const Json& wallet : bonus.as_array()) {
    if (wallet.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'currency')"));
    const std::string currency = pad_end(text_of(field(&wallet, "currency")), 8);
    rows.push_back(row(currency + " " + text_of(field(&wallet, "amount")) + " (bonus)", &dim, false));
  }
  if (wallets.as_array().empty() && bonus.as_array().empty()) {
    rows.push_back(row("No wallets returned.", &dim, false));
  }
  return cppan::Json::array(std::move(rows));
}
[[nodiscard]] const cppan::Json* teamRowsFast(bool enabled, const cppan::Json& tasks) {
  if (enabled && tasks.is_array() && tasks.as_array().empty()) {
    static const cppan::Json value = []() {
      const cppan::Result<cppan::Json> built = teamRows(true, cppan::Json::array());
      return built.has_value() ? *built : cppan::Json::array();
    }();
    return &value;
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = teamRows(enabled, tasks);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] const cppan::Json* balanceRowsFast(const cppan::Json& state, const cppan::Json& wallets,
                                                  const cppan::Json& bonus, const cppan::Json& note) {
  if (state.is_object() && wallets.is_array() && wallets.as_array().empty() &&
      bonus.is_array() && bonus.as_array().empty() && note.is_string() && note.as_string().empty()) {
    const cppan::Json* status = field(&state, "status");
    if (status != nullptr && status->is_string() && status->as_string() == "credential-stored") {
      static const cppan::Json value = []() {
        const cppan::Result<cppan::Json> built = balanceRows(
            cppan::Json::object({{"status", cppan::Json::string("credential-stored")}}),
            cppan::Json::array(), cppan::Json::array(), cppan::Json::string(""));
        return built.has_value() ? *built : cppan::Json::array();
      }();
      return &value;
    }
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = balanceRows(state, wallets, bonus, note);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
}  // namespace team_account
