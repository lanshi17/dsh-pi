// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import clipboard;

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
  registry.add("osc52Sequence", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("osc52Sequence", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "osc52Sequence", 0);
    return cppan::encode_result(clipboard::osc52Sequence(arg0));
  });

  registry.add("classifyMultiplexer", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("classifyMultiplexer", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "classifyMultiplexer", 0);
    return cppan::encode_result(clipboard::classifyMultiplexer(arg0));
  });

  registry.add("clipboardSequences", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("clipboardSequences", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "clipboardSequences", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "clipboardSequences", 1);
    return cppan::encode_result(clipboard::clipboardSequences(arg0, arg1));
  });

  registry.add("clipboardFacts", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("clipboardFacts", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "clipboardFacts", 0);
    return cppan::encode_result(clipboard::clipboardFacts(arg0));
  });

  registry.add("assistantAnswerText", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("assistantAnswerText", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "assistantAnswerText", 0);
    return cppan::encode_result(clipboard::assistantAnswerText(arg0));
  });

  registry.add("recordAssistantAnswer", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("recordAssistantAnswer", args.size(), 3, 3);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "recordAssistantAnswer", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "recordAssistantAnswer", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "recordAssistantAnswer", 2);
    return cppan::encode_result(clipboard::recordAssistantAnswer(arg0, arg1, arg2));
  });

  registry.add("assistantAnswerAt", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("assistantAnswerAt", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "assistantAnswerAt", 0);
    const auto arg1 = cppan::decode<double>(args.at(1), "assistantAnswerAt", 1);
    return cppan::encode_result(clipboard::assistantAnswerAt(arg0, arg1));
  });

  registry.add("parseCodeBlocks", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("parseCodeBlocks", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "parseCodeBlocks", 0);
    return cppan::encode_result(clipboard::parseCodeBlocks(arg0));
  });

  registry.add("codeBlocks", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("codeBlocks", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "codeBlocks", 0);
    return cppan::encode_result(clipboard::codeBlocks(arg0));
  });

  registry.add("lastCodeBlock", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("lastCodeBlock", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "lastCodeBlock", 0);
    return cppan::encode_result(clipboard::lastCodeBlock(arg0));
  });

  registry.add("selectCodeBlock", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("selectCodeBlock", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "selectCodeBlock", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "selectCodeBlock", 1);
    return cppan::encode_result(clipboard::selectCodeBlock(arg0, arg1));
  });

  registry.add("codeLanguages", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("codeLanguages", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "codeLanguages", 0);
    return cppan::encode_result(clipboard::codeLanguages(arg0));
  });

  registry.add("codeExtension", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("codeExtension", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "codeExtension", 0);
    return cppan::encode_result(clipboard::codeExtension(arg0));
  });

  registry.add("normalizeLanguage", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("normalizeLanguage", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "normalizeLanguage", 0);
    return cppan::encode_result(clipboard::normalizeLanguage(arg0));
  });

  registry.add("clipboardIsLocal", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("clipboardIsLocal", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "clipboardIsLocal", 0);
    return cppan::encode_result(clipboard::clipboardIsLocal(arg0));
  });

}
