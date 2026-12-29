// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import rules;

namespace {

template <typename... Args>
[[noreturn]] void bad_arity(const char* fn, std::size_t got, std::size_t lowest,
                            std::size_t highest) {
  std::string expected = std::to_string(lowest);
  if (highest != lowest) expected += " to " + std::to_string(highest);
  throw cppan::PortError{"TypeError", std::string(fn) + "() takes " + expected +
                                            " arguments (" + std::to_string(got) + " given)"};
}

}  // namespace

void cppan_register(cppan::Registry& registry) {
  registry.add("ruleFilePath", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 5) bad_arity("ruleFilePath", args.size(), 5, 5);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "ruleFilePath", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "ruleFilePath", 1);
    const auto arg2 = cppan::decode<std::string_view>(args.at(2), "ruleFilePath", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "ruleFilePath", 3);
    const auto arg4 = cppan::decode<std::string_view>(args.at(4), "ruleFilePath", 4);
    return cppan::encode_result(rules::ruleFilePath(arg0, arg1, arg2, arg3, arg4));
  });

  registry.add("readRuleFile", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("readRuleFile", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "readRuleFile", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "readRuleFile", 1);
    return cppan::encode_result(rules::readRuleFile(arg0, arg1));
  });

  registry.add("ruleFileUnreadable", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("ruleFileUnreadable", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "ruleFileUnreadable", 0);
    return cppan::encode_result(rules::ruleFileUnreadable(arg0));
  });

  registry.add("parseRuleLines", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("parseRuleLines", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "parseRuleLines", 0);
    return cppan::encode_result(rules::parseRuleLines(arg0));
  });

  registry.add("parseRuleEntries", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("parseRuleEntries", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "parseRuleEntries", 0);
    return cppan::encode_result(rules::parseRuleEntries(arg0));
  });

  registry.add("loadRules", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 4) bad_arity("loadRules", args.size(), 4, 4);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "loadRules", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "loadRules", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "loadRules", 2);
    const auto arg3 = cppan::decode<std::string_view>(args.at(3), "loadRules", 3);
    return cppan::encode_result(rules::loadRules(arg0, arg1, arg2, arg3));
  });

  registry.add("addRule", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 6) bad_arity("addRule", args.size(), 6, 6);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "addRule", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "addRule", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "addRule", 2);
    const auto arg3 = cppan::decode<std::string_view>(args.at(3), "addRule", 3);
    const auto arg4 = cppan::decode<cppan::Json>(args.at(4), "addRule", 4);
    const auto arg5 = cppan::decode<std::string_view>(args.at(5), "addRule", 5);
    return cppan::encode_result(rules::addRule(arg0, arg1, arg2, arg3, arg4, arg5));
  });

  registry.add("clearRules", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 5) bad_arity("clearRules", args.size(), 5, 5);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "clearRules", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "clearRules", 1);
    const auto arg2 = cppan::decode<std::string_view>(args.at(2), "clearRules", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "clearRules", 3);
    const auto arg4 = cppan::decode<std::string_view>(args.at(4), "clearRules", 4);
    return cppan::encode_result(rules::clearRules(arg0, arg1, arg2, arg3, arg4));
  });

  registry.add("removeRule", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 6) bad_arity("removeRule", args.size(), 6, 6);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "removeRule", 0);
    const auto arg1 = cppan::decode<double>(args.at(1), "removeRule", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "removeRule", 2);
    const auto arg3 = cppan::decode<std::string_view>(args.at(3), "removeRule", 3);
    const auto arg4 = cppan::decode<cppan::Json>(args.at(4), "removeRule", 4);
    const auto arg5 = cppan::decode<std::string_view>(args.at(5), "removeRule", 5);
    return cppan::encode_result(rules::removeRule(arg0, arg1, arg2, arg3, arg4, arg5));
  });

  registry.add("editRule", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 7) bad_arity("editRule", args.size(), 7, 7);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "editRule", 0);
    const auto arg1 = cppan::decode<double>(args.at(1), "editRule", 1);
    const auto arg2 = cppan::decode<std::string_view>(args.at(2), "editRule", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "editRule", 3);
    const auto arg4 = cppan::decode<std::string_view>(args.at(4), "editRule", 4);
    const auto arg5 = cppan::decode<cppan::Json>(args.at(5), "editRule", 5);
    const auto arg6 = cppan::decode<std::string_view>(args.at(6), "editRule", 6);
    return cppan::encode_result(rules::editRule(arg0, arg1, arg2, arg3, arg4, arg5, arg6));
  });

  registry.add("ruleBudget", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("ruleBudget", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "ruleBudget", 0);
    return cppan::encode_result(rules::ruleBudget(arg0));
  });

  registry.add("formatRuleList", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("formatRuleList", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "formatRuleList", 0);
    return cppan::encode_result(rules::formatRuleList(arg0));
  });

  registry.add("formatRulesSection", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("formatRulesSection", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "formatRulesSection", 0);
    return cppan::encode_result(rules::formatRulesSection(arg0));
  });

}
