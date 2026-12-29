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

  registry.add("skillRoots", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 4) bad_arity("skillRoots", args.size(), 4, 4);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "skillRoots", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "skillRoots", 1);
    const auto arg2 = cppan::decode<std::string_view>(args.at(2), "skillRoots", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "skillRoots", 3);
    return cppan::encode_result(targets::skillRoots(arg0, arg1, arg2, arg3));
  });

  registry.add("listEvolutionTargets", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 5) bad_arity("listEvolutionTargets", args.size(), 5, 5);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "listEvolutionTargets", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "listEvolutionTargets", 1);
    const auto arg2 = cppan::decode<std::string_view>(args.at(2), "listEvolutionTargets", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "listEvolutionTargets", 3);
    const auto arg4 = cppan::decode<cppan::Json>(args.at(4), "listEvolutionTargets", 4);
    return cppan::encode_result(targets::listEvolutionTargets(arg0, arg1, arg2, arg3, arg4));
  });

  registry.add("resolveEvolutionTarget", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 6) bad_arity("resolveEvolutionTarget", args.size(), 6, 6);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "resolveEvolutionTarget", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "resolveEvolutionTarget", 1);
    const auto arg2 = cppan::decode<std::string_view>(args.at(2), "resolveEvolutionTarget", 2);
    const auto arg3 = cppan::decode<std::string_view>(args.at(3), "resolveEvolutionTarget", 3);
    const auto arg4 = cppan::decode<cppan::Json>(args.at(4), "resolveEvolutionTarget", 4);
    const auto arg5 = cppan::decode<cppan::Json>(args.at(5), "resolveEvolutionTarget", 5);
    return cppan::encode_result(targets::resolveEvolutionTarget(arg0, arg1, arg2, arg3, arg4, arg5));
  });

  registry.add("readSkillFiles", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("readSkillFiles", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "readSkillFiles", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "readSkillFiles", 1);
    return cppan::encode_result(targets::readSkillFiles(arg0, arg1));
  });

  registry.add("readTargetBaseFiles", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 4) bad_arity("readTargetBaseFiles", args.size(), 4, 4);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "readTargetBaseFiles", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "readTargetBaseFiles", 1);
    const auto arg2 = cppan::decode<std::string_view>(args.at(2), "readTargetBaseFiles", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "readTargetBaseFiles", 3);
    return cppan::encode_result(targets::readTargetBaseFiles(arg0, arg1, arg2, arg3));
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

  registry.add("hashFileMap", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("hashFileMap", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "hashFileMap", 0);
    return cppan::encode_result(targets::hashFileMap(arg0));
  });

  registry.add("hashText", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("hashText", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "hashText", 0);
    return cppan::encode_result(targets::hashText(arg0));
  });

  registry.add("promptApplyPath", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 4) bad_arity("promptApplyPath", args.size(), 4, 4);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "promptApplyPath", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "promptApplyPath", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "promptApplyPath", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "promptApplyPath", 3);
    return cppan::encode_result(targets::promptApplyPath(arg0, arg1, arg2, arg3));
  });

  registry.add("writeTextFile", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("writeTextFile", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "writeTextFile", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "writeTextFile", 1);
    return cppan::encode_result(targets::writeTextFile(arg0, arg1));
  });

  registry.add("removeTextFile", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("removeTextFile", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "removeTextFile", 0);
    return cppan::encode_result(targets::removeTextFile(arg0));
  });

  registry.add("readTextFileIfPresent", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("readTextFileIfPresent", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "readTextFileIfPresent", 0);
    return cppan::encode_result(targets::readTextFileIfPresent(arg0));
  });

  registry.add("assertRealSkillDirectory", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("assertRealSkillDirectory", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "assertRealSkillDirectory", 0);
    return cppan::encode_result(targets::assertRealSkillDirectory(arg0));
  });

  registry.add("skillFilePath", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("skillFilePath", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "skillFilePath", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "skillFilePath", 1);
    return cppan::encode_result(targets::skillFilePath(arg0, arg1));
  });

  registry.add("readEffectivePrompt", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 4) bad_arity("readEffectivePrompt", args.size(), 4, 4);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "readEffectivePrompt", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "readEffectivePrompt", 1);
    const auto arg2 = cppan::decode<std::string_view>(args.at(2), "readEffectivePrompt", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "readEffectivePrompt", 3);
    return cppan::encode_result(targets::readEffectivePrompt(arg0, arg1, arg2, arg3));
  });

}
