// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import prompt_history;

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
  registry.add("rememberPrompt", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("rememberPrompt", args.size(), 3, 3);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "rememberPrompt", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "rememberPrompt", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "rememberPrompt", 2);
    return cppan::encode_result(prompt_history::rememberPrompt(arg0, arg1, arg2));
  });

  registry.add("promptHistoryPosition", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("promptHistoryPosition", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "promptHistoryPosition", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "promptHistoryPosition", 1);
    return cppan::encode_result(prompt_history::promptHistoryPosition(arg0, arg1));
  });

  registry.add("filterPromptHistory", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("filterPromptHistory", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "filterPromptHistory", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "filterPromptHistory", 1);
    return cppan::encode_result(prompt_history::filterPromptHistory(arg0, arg1));
  });

}
