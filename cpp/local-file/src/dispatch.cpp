// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import local_file;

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
  registry.add("localRoot", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("localRoot", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "localRoot", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "localRoot", 1);
    return cppan::encode_result(local_file::localRoot(arg0, arg1));
  });

  registry.add("resolveLocalTarget", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("resolveLocalTarget", args.size(), 3, 3);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "resolveLocalTarget", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "resolveLocalTarget", 1);
    const auto arg2 = cppan::decode<std::string_view>(args.at(2), "resolveLocalTarget", 2);
    return cppan::encode_result(local_file::resolveLocalTarget(arg0, arg1, arg2));
  });

  registry.add("listLocalFiles", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("listLocalFiles", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "listLocalFiles", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "listLocalFiles", 1);
    return cppan::encode_result(local_file::listLocalFiles(arg0, arg1));
  });

  registry.add("createLocalFile", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("createLocalFile", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "createLocalFile", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "createLocalFile", 1);
    return cppan::encode_result(local_file::createLocalFile(arg0, arg1));
  });

  registry.add("parseEditorCommand", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("parseEditorCommand", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "parseEditorCommand", 0);
    return cppan::encode_result(local_file::parseEditorCommand(arg0));
  });

  registry.add("editorCommandFromEnv", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("editorCommandFromEnv", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "editorCommandFromEnv", 0);
    return cppan::encode_result(local_file::editorCommandFromEnv(arg0));
  });

  registry.add("runEditor", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("runEditor", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "runEditor", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "runEditor", 1);
    return cppan::encode_result(local_file::runEditor(arg0, arg1));
  });

}
