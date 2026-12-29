// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import judge;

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
  registry.add("approvalState", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("approvalState", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "approvalState", 0);
    return cppan::encode_result(judge::approvalState(arg0));
  });

  registry.add("approvalQuestions", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (!args.empty()) bad_arity("approvalQuestions", args.size(), 0, 0);
    return cppan::encode_result(judge::approvalQuestions());
  });

  registry.add("approvalDecision", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("approvalDecision", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "approvalDecision", 0);
    const auto arg1 = cppan::decode<double>(args.at(1), "approvalDecision", 1);
    return cppan::encode_result(judge::approvalDecision(arg0, arg1));
  });

  registry.add("buildQuestionPlan", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("buildQuestionPlan", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "buildQuestionPlan", 0);
    return cppan::encode_result(judge::buildQuestionPlan(arg0));
  });

  registry.add("readQuestionPlan", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 4) bad_arity("readQuestionPlan", args.size(), 4, 4);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "readQuestionPlan", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "readQuestionPlan", 1);
    const auto arg2 = cppan::decode<double>(args.at(2), "readQuestionPlan", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "readQuestionPlan", 3);
    return cppan::encode_result(judge::readQuestionPlan(arg0, arg1, arg2, arg3));
  });

}
