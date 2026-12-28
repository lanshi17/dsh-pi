// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import slash;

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
  registry.add("isAliasCommand", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("isAliasCommand", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "isAliasCommand", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "isAliasCommand", 1);
    return cppan::encode_result(slash::isAliasCommand(arg0, arg1));
  });

  registry.add("commandGroupTitle", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("commandGroupTitle", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "commandGroupTitle", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "commandGroupTitle", 1);
    return cppan::encode_result(slash::commandGroupTitle(arg0, arg1));
  });

  registry.add("hintAlternatives", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("hintAlternatives", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "hintAlternatives", 0);
    return cppan::encode_result(slash::hintAlternatives(arg0));
  });

  registry.add("argumentCompletions", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("argumentCompletions", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "argumentCompletions", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "argumentCompletions", 1);
    return cppan::encode_result(slash::argumentCompletions(arg0, arg1));
  });

  registry.add("toSlashCompletion", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("toSlashCompletion", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "toSlashCompletion", 0);
    return cppan::encode_result(slash::toSlashCompletion(arg0));
  });

  registry.add("piSkillsArgumentCompletions", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("piSkillsArgumentCompletions", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "piSkillsArgumentCompletions", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "piSkillsArgumentCompletions", 1);
    return cppan::encode_result(slash::piSkillsArgumentCompletions(arg0, arg1));
  });

  registry.add("skillArgumentCompletions", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 4) bad_arity("skillArgumentCompletions", args.size(), 4, 4);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "skillArgumentCompletions", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "skillArgumentCompletions", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "skillArgumentCompletions", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "skillArgumentCompletions", 3);
    return cppan::encode_result(slash::skillArgumentCompletions(arg0, arg1, arg2, arg3));
  });

  registry.add("helpCommandCompletions", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("helpCommandCompletions", args.size(), 3, 3);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "helpCommandCompletions", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "helpCommandCompletions", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "helpCommandCompletions", 2);
    return cppan::encode_result(slash::helpCommandCompletions(arg0, arg1, arg2));
  });

  registry.add("helpEntry", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("helpEntry", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "helpEntry", 0);
    return cppan::encode_result(slash::helpEntry(arg0));
  });

  registry.add("groupCommands", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("groupCommands", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "groupCommands", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "groupCommands", 1);
    return cppan::encode_result(slash::groupCommands(arg0, arg1));
  });

  registry.add("searchHelpCommands", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("searchHelpCommands", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "searchHelpCommands", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "searchHelpCommands", 1);
    return cppan::encode_result(slash::searchHelpCommands(arg0, arg1));
  });

  registry.add("findHelpCommand", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("findHelpCommand", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "findHelpCommand", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "findHelpCommand", 1);
    return cppan::encode_result(slash::findHelpCommand(arg0, arg1));
  });

  registry.add("unknownCommandNotice", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("unknownCommandNotice", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "unknownCommandNotice", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "unknownCommandNotice", 1);
    return cppan::encode_result(slash::unknownCommandNotice(arg0, arg1));
  });

}
