// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import git;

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
  registry.add("parseGitRequest", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("parseGitRequest", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "parseGitRequest", 0);
    return cppan::encode_result(git::parseGitRequest(arg0));
  });

  registry.add("parseGitStatus", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("parseGitStatus", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "parseGitStatus", 0);
    return cppan::encode_result(git::parseGitStatus(arg0));
  });

  registry.add("gitStatusGroups", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("gitStatusGroups", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "gitStatusGroups", 0);
    return cppan::encode_result(git::gitStatusGroups(arg0));
  });

  registry.add("branchSummary", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("branchSummary", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "branchSummary", 0);
    return cppan::encode_result(git::branchSummary(arg0));
  });

  registry.add("statusRows", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("statusRows", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "statusRows", 0);
    return cppan::encode_result(git::statusRows(arg0));
  });

  registry.add("patchTone", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("patchTone", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "patchTone", 0);
    return cppan::encode_result(git::patchTone(arg0));
  });

  registry.add("parseGitLog", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("parseGitLog", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "parseGitLog", 0);
    return cppan::encode_result(git::parseGitLog(arg0));
  });

  registry.add("createGitRunner", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (!args.empty()) bad_arity("createGitRunner", args.size(), 0, 0);
    return cppan::encode_result(git::createGitRunner());
  });

}
