// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import prompt_prediction;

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
  registry.add("sanitizePrediction", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("sanitizePrediction", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "sanitizePrediction", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "sanitizePrediction", 1);
    return cppan::encode_result(prompt_prediction::sanitizePrediction(arg0, arg1));
  });

  registry.add("ghostSuffix", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("ghostSuffix", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "ghostSuffix", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "ghostSuffix", 1);
    return cppan::encode_result(prompt_prediction::ghostSuffix(arg0, arg1));
  });

  registry.add("buildPromptPredictionInput", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("buildPromptPredictionInput", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "buildPromptPredictionInput", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "buildPromptPredictionInput", 1);
    return cppan::encode_result(prompt_prediction::buildPromptPredictionInput(arg0, arg1));
  });

}
