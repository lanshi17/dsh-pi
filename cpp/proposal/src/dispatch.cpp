// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import proposal;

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
  registry.add("parseProposalJson", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("parseProposalJson", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "parseProposalJson", 0);
    return cppan::encode_result(proposal::parseProposalJson(arg0));
  });

  registry.add("optimizerRequestPayload", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("optimizerRequestPayload", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "optimizerRequestPayload", 0);
    return cppan::encode_result(proposal::optimizerRequestPayload(arg0));
  });

  registry.add("renderCandidateDiff", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("renderCandidateDiff", args.size(), 3, 3);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "renderCandidateDiff", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "renderCandidateDiff", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "renderCandidateDiff", 2);
    return cppan::encode_result(proposal::renderCandidateDiff(arg0, arg1, arg2));
  });

}
