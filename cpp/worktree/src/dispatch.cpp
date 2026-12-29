// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import worktree;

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
  registry.add("defaultWorktreeBranch", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("defaultWorktreeBranch", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "defaultWorktreeBranch", 0);
    return cppan::encode_result(worktree::defaultWorktreeBranch(arg0));
  });

  registry.add("isValidWorktreeBranch", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("isValidWorktreeBranch", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "isValidWorktreeBranch", 0);
    return cppan::encode_result(worktree::isValidWorktreeBranch(arg0));
  });

  registry.add("parseWorktreeList", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("parseWorktreeList", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "parseWorktreeList", 0);
    return cppan::encode_result(worktree::parseWorktreeList(arg0));
  });

  registry.add("worktreePathFor", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("worktreePathFor", args.size(), 3, 3);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "worktreePathFor", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "worktreePathFor", 1);
    const auto arg2 = cppan::decode<std::string_view>(args.at(2), "worktreePathFor", 2);
    return cppan::encode_result(worktree::worktreePathFor(arg0, arg1, arg2));
  });

  registry.add("worktreeRows", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("worktreeRows", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "worktreeRows", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "worktreeRows", 1);
    return cppan::encode_result(worktree::worktreeRows(arg0, arg1));
  });

  registry.add("resolveWorktreeTarget", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("resolveWorktreeTarget", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "resolveWorktreeTarget", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "resolveWorktreeTarget", 1);
    return cppan::encode_result(worktree::resolveWorktreeTarget(arg0, arg1));
  });

  registry.add("worktreesHome", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("worktreesHome", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "worktreesHome", 0);
    return cppan::encode_result(worktree::worktreesHome(arg0));
  });

}
