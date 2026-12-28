// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import side_question;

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
  registry.add("recentConversation", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("recentConversation", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "recentConversation", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "recentConversation", 1);
    return cppan::encode_result(side_question::recentConversation(arg0, arg1));
  });

  registry.add("buildSideQuestionPrompt", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("buildSideQuestionPrompt", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "buildSideQuestionPrompt", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "buildSideQuestionPrompt", 1);
    return cppan::encode_result(side_question::buildSideQuestionPrompt(arg0, arg1));
  });

}
