// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import memory_store;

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
  registry.add("sanitizeMemoryText", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("sanitizeMemoryText", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "sanitizeMemoryText", 0);
    return cppan::encode_result(memory_store::sanitizeMemoryText(arg0));
  });

  registry.add("normalizeMemoryText", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("normalizeMemoryText", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "normalizeMemoryText", 0);
    return cppan::encode_result(memory_store::normalizeMemoryText(arg0));
  });

  registry.add("memoryFilePath", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 5) bad_arity("memoryFilePath", args.size(), 5, 5);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "memoryFilePath", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "memoryFilePath", 1);
    const auto arg2 = cppan::decode<std::string_view>(args.at(2), "memoryFilePath", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "memoryFilePath", 3);
    const auto arg4 = cppan::decode<std::string_view>(args.at(4), "memoryFilePath", 4);
    return cppan::encode_result(memory_store::memoryFilePath(arg0, arg1, arg2, arg3, arg4));
  });

  registry.add("readMemoryFile", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("readMemoryFile", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "readMemoryFile", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "readMemoryFile", 1);
    return cppan::encode_result(memory_store::readMemoryFile(arg0, arg1));
  });

  registry.add("loadMemory", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 4) bad_arity("loadMemory", args.size(), 4, 4);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "loadMemory", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "loadMemory", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "loadMemory", 2);
    const auto arg3 = cppan::decode<std::string_view>(args.at(3), "loadMemory", 3);
    return cppan::encode_result(memory_store::loadMemory(arg0, arg1, arg2, arg3));
  });

  registry.add("formatMemorySection", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("formatMemorySection", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "formatMemorySection", 0);
    return cppan::encode_result(memory_store::formatMemorySection(arg0));
  });

}
