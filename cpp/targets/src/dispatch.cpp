// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import targets;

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
  registry.add("fileLimits", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("fileLimits", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "fileLimits", 0);
    return cppan::encode_result(targets::fileLimits(arg0));
  });

  registry.add("isSafeRelativeFile", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("isSafeRelativeFile", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "isSafeRelativeFile", 0);
    return cppan::encode_result(targets::isSafeRelativeFile(arg0));
  });

  registry.add("validateCandidateFiles", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("validateCandidateFiles", args.size(), 3, 3);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "validateCandidateFiles", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "validateCandidateFiles", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "validateCandidateFiles", 2);
    return cppan::encode_result(targets::validateCandidateFiles(arg0, arg1, arg2));
  });

  registry.add("skillFilePath", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("skillFilePath", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "skillFilePath", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "skillFilePath", 1);
    return cppan::encode_result(targets::skillFilePath(arg0, arg1));
  });

}
