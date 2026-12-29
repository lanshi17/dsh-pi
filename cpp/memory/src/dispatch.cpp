// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import memory;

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
  registry.add("removeMemory", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 6) bad_arity("removeMemory", args.size(), 6, 6);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "removeMemory", 0);
    const auto arg1 = cppan::decode<double>(args.at(1), "removeMemory", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "removeMemory", 2);
    const auto arg3 = cppan::decode<std::string_view>(args.at(3), "removeMemory", 3);
    const auto arg4 = cppan::decode<cppan::Json>(args.at(4), "removeMemory", 4);
    const auto arg5 = cppan::decode<std::string_view>(args.at(5), "removeMemory", 5);
    return cppan::encode_result(memory::removeMemory(arg0, arg1, arg2, arg3, arg4, arg5));
  });

  registry.add("editMemory", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 7) bad_arity("editMemory", args.size(), 7, 7);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "editMemory", 0);
    const auto arg1 = cppan::decode<double>(args.at(1), "editMemory", 1);
    const auto arg2 = cppan::decode<std::string_view>(args.at(2), "editMemory", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "editMemory", 3);
    const auto arg4 = cppan::decode<std::string_view>(args.at(4), "editMemory", 4);
    const auto arg5 = cppan::decode<cppan::Json>(args.at(5), "editMemory", 5);
    const auto arg6 = cppan::decode<std::string_view>(args.at(6), "editMemory", 6);
    return cppan::encode_result(memory::editMemory(arg0, arg1, arg2, arg3, arg4, arg5, arg6));
  });

  registry.add("clearMemory", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 5) bad_arity("clearMemory", args.size(), 5, 5);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "clearMemory", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "clearMemory", 1);
    const auto arg2 = cppan::decode<std::string_view>(args.at(2), "clearMemory", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "clearMemory", 3);
    const auto arg4 = cppan::decode<std::string_view>(args.at(4), "clearMemory", 4);
    return cppan::encode_result(memory::clearMemory(arg0, arg1, arg2, arg3, arg4));
  });

  registry.add("memoryFileUnreadable", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("memoryFileUnreadable", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "memoryFileUnreadable", 0);
    return cppan::encode_result(memory::memoryFileUnreadable(arg0));
  });

  registry.add("listMemory", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("listMemory", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "listMemory", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "listMemory", 1);
    return cppan::encode_result(memory::listMemory(arg0, arg1));
  });

  registry.add("memoryBudget", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("memoryBudget", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "memoryBudget", 0);
    return cppan::encode_result(memory::memoryBudget(arg0));
  });

  registry.add("formatMemoryList", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("formatMemoryList", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "formatMemoryList", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "formatMemoryList", 1);
    return cppan::encode_result(memory::formatMemoryList(arg0, arg1));
  });

  registry.add("formatMemoryExport", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("formatMemoryExport", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "formatMemoryExport", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "formatMemoryExport", 1);
    return cppan::encode_result(memory::formatMemoryExport(arg0, arg1));
  });

  registry.add("parseMemoryExport", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("parseMemoryExport", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "parseMemoryExport", 0);
    return cppan::encode_result(memory::parseMemoryExport(arg0));
  });

  registry.add("parseMemoryTransfer", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("parseMemoryTransfer", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "parseMemoryTransfer", 0);
    return cppan::encode_result(memory::parseMemoryTransfer(arg0));
  });

  registry.add("importMemory", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 7) bad_arity("importMemory", args.size(), 7, 7);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "importMemory", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "importMemory", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "importMemory", 2);
    const auto arg3 = cppan::decode<std::string_view>(args.at(3), "importMemory", 3);
    const auto arg4 = cppan::decode<cppan::Json>(args.at(4), "importMemory", 4);
    const auto arg5 = cppan::decode<cppan::Json>(args.at(5), "importMemory", 5);
    const auto arg6 = cppan::decode<std::string_view>(args.at(6), "importMemory", 6);
    return cppan::encode_result(memory::importMemory(arg0, arg1, arg2, arg3, arg4, arg5, arg6));
  });

  registry.add("memoryTransferPath", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("memoryTransferPath", args.size(), 3, 3);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "memoryTransferPath", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "memoryTransferPath", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "memoryTransferPath", 2);
    return cppan::encode_result(memory::memoryTransferPath(arg0, arg1, arg2));
  });

  registry.add("exportMemoryToFile", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 6) bad_arity("exportMemoryToFile", args.size(), 6, 6);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "exportMemoryToFile", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "exportMemoryToFile", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "exportMemoryToFile", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "exportMemoryToFile", 3);
    const auto arg4 = cppan::decode<cppan::Json>(args.at(4), "exportMemoryToFile", 4);
    const auto arg5 = cppan::decode<std::string_view>(args.at(5), "exportMemoryToFile", 5);
    return cppan::encode_result(memory::exportMemoryToFile(arg0, arg1, arg2, arg3, arg4, arg5));
  });

  registry.add("importMemoryFromFile", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 6) bad_arity("importMemoryFromFile", args.size(), 6, 6);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "importMemoryFromFile", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "importMemoryFromFile", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "importMemoryFromFile", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "importMemoryFromFile", 3);
    const auto arg4 = cppan::decode<cppan::Json>(args.at(4), "importMemoryFromFile", 4);
    const auto arg5 = cppan::decode<std::string_view>(args.at(5), "importMemoryFromFile", 5);
    return cppan::encode_result(memory::importMemoryFromFile(arg0, arg1, arg2, arg3, arg4, arg5));
  });

}
