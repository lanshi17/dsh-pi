// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import helpers;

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
  registry.add("nextInCycle", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("nextInCycle", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "nextInCycle", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "nextInCycle", 1);
    return cppan::encode_result(helpers::nextInCycle(arg0, arg1));
  });

  registry.add("computeEditorMaxHeight", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("computeEditorMaxHeight", args.size(), 1, 1);
    const auto arg0 = cppan::decode<double>(args.at(0), "computeEditorMaxHeight", 0);
    return cppan::encode_result(helpers::computeEditorMaxHeight(arg0));
  });

  registry.add("actionHints", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("actionHints", args.size(), 3, 3);
    const auto arg0 = cppan::decode<double>(args.at(0), "actionHints", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "actionHints", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "actionHints", 2);
    return cppan::encode_result(helpers::actionHints(arg0, arg1, arg2));
  });

  registry.add("formatCwd", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("formatCwd", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "formatCwd", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "formatCwd", 1);
    return cppan::encode_result(helpers::formatCwd(arg0, arg1));
  });

  registry.add("shortenCwd", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("shortenCwd", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "shortenCwd", 0);
    const auto arg1 = cppan::decode<double>(args.at(1), "shortenCwd", 1);
    return cppan::encode_result(helpers::shortenCwd(arg0, arg1));
  });

  registry.add("transcriptToolCallIdsFrom", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("transcriptToolCallIdsFrom", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "transcriptToolCallIdsFrom", 0);
    return cppan::encode_result(helpers::transcriptToolCallIdsFrom(arg0));
  });

  registry.add("transcriptToolCallIds", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("transcriptToolCallIds", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "transcriptToolCallIds", 0);
    return cppan::encode_result(helpers::transcriptToolCallIds(arg0));
  });

  registry.add("isCompactCheckpoint", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("isCompactCheckpoint", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "isCompactCheckpoint", 0);
    return cppan::encode_result(helpers::isCompactCheckpoint(arg0));
  });

  registry.add("sessionReferenceCard", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("sessionReferenceCard", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "sessionReferenceCard", 0);
    return cppan::encode_result(helpers::sessionReferenceCard(arg0));
  });

}
