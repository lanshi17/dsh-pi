// Port of src.app.builtin-plugins (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module builtin_plugins;
namespace builtin_plugins {
namespace {
using cppan::Json;
struct Meta {
  const char* id;
  const char* key;
  const char* title_en;
  const char* title_zh;
  const char* description_en;
  const char* description_zh;
};
const Meta TABLE[] = {
    {"orchestration", "orchestration", "Orchestration & swarm", "编排与集群",
     "Structured decisions, bounded delegation, swarm admission and the supervisor workflow.",
     "结构化决策、受限委派、集群准入与 supervisor 工作流。"},
    {"judge", "typesafe", "TypeSafe judge", "TypeSafe 自动判断",
     "Automatic approval and choice-question answers through the configured TypeSafe route.",
     "通过已配置的 TypeSafe 路由自动处理审批与选择题。"},
    {"provider-extensions", "providerExtensions", "DeepSeek provider extensions", "DeepSeek 供应商扩展",
     "DeepSeek media, web-search and recovery behavior over Anthropic Messages and OpenAI Responses routes.",
     "在 Anthropic Messages 与 OpenAI Responses 路由上的 DeepSeek 媒体、搜索与恢复行为。"},
    {"model-failover", "modelFailover", "Model quota failover", "模型额度自动切换",
     "Switch to the next available model when the current model quota is exhausted, preferring the same model on another provider.",
     "当前模型额度用尽时自动切换到下一个可用模型，优先切换到其他提供商的同一模型。"},
    {"lsp", "lsp", "LSP tool", "LSP 工具",
     "Model-callable language-server navigation and diagnostics configured in ~/.dsh-pi/lsp.json.",
     "通过 ~/.dsh-pi/lsp.json 配置的模型可调用语言服务器导航与诊断。"},
    {"dap", "dap", "DAP tool", "DAP 调试工具",
     "Model-callable debug adapters configured in ~/.dsh-pi/dap.json.",
     "通过 ~/.dsh-pi/dap.json 配置的模型可调用调试适配器。"},
    {"browser", "browser", "Browser tool", "浏览器工具",
     "Local Chrome control over CDP configured in ~/.dsh-pi/browser.json.",
     "通过 ~/.dsh-pi/browser.json 配置的本地 Chrome CDP 控制工具。"},
    {"devlex", "devlex", "DevLex terminology", "DevLex 术语检索",
     "Code search and Q&A support through the DevLex MCP terminology service: resolve jargon, colloquial descriptions and UI symptoms to canonical concepts and search keywords.",
     "通过 DevLex MCP 术语服务辅助代码检索与问答：将开发者黑话、口语描述与界面现象解析为规范概念和检索关键词。"},
    {"hooks", "hooks", "Hooks", "Hooks",
     "Trusted shell hooks from .dsh-pi/hooks.json around session, tool and turn events.",
     "来自 .dsh-pi/hooks.json 的可信 shell hooks，覆盖会话、工具与轮次事件。"},
    {"custom-tools", "customTools", "Custom tools", "自定义工具",
     "Trusted .dsh-pi/tools/*.js modules registered in the DSH tool registry.",
     "来自 .dsh-pi/tools/*.js 的可信模块，注册进 DSH 工具表。"},
    {"web-search", "webSearch", "Web search fallback", "备用联网搜索",
     "The dsh-pi-public fallback search provider.", "dsh-pi-public 备用搜索提供商。"},
    {"ocr", "ocrProvider", "OCR", "OCR 文档识别",
     "dsh_ocr and the DeepSeek, MinerU and PaddleOCR provider settings.",
     "dsh_ocr 与 DeepSeek、MinerU、PaddleOCR 供应商设置。"},
    {"security", "security", "Security scans", "安全扫描",
     "Local semgrep/trivy scanner runs and stored findings.", "本地 semgrep/trivy 扫描与发现结果存储。"},
    {"collab", "collab", "Collab viewer", "协作查看器",
     "Loopback read-only transcript viewer links and /join.", "本机回环只读会话查看器链接与 /join。"},
    {"evolution", "evolution", "Self-evolution", "自演化",
     "SkillRegistry candidate proposals, evaluation and background evolution cycles.",
     "SkillRegistry 候选提案、评估与后台自演化循环。"},
    {"advisor", "advisor", "Advisor", "顾问审查",
     "A second-model review of each finished turn injected at the next step.",
     "由第二个模型审查已结束的轮次，并在下一步注入建议。"},
    {"prompt-commands", "commands", "Prompt commands", "提示词命令",
     "Markdown /dsh-<name> commands from .dsh-pi/commands and ~/.dsh-pi/commands.",
     "来自 .dsh-pi/commands 与 ~/.dsh-pi/commands 的 Markdown /dsh-<name> 命令。"},
    {"magic-keywords", "magicKeywords", "Magic keywords", "魔法关键词",
     "Hidden per-turn notices for ultrathink, chillax, orchestrate, workflowz and jevify.",
     "为 ultrathink、chillax、orchestrate、workflowz、jevify 注入每轮隐藏提示。"},
};
[[nodiscard]] std::string normalize_posix(std::string_view path) {
  const bool absolute = !path.empty() && path.front() == '/';
  std::vector<std::string> segments;
  for (std::size_t start = 0; start <= path.size();) {
    const std::size_t slash = path.find('/', start);
    const std::string seg = slash == std::string_view::npos
        ? std::string(path.substr(start))
        : std::string(path.substr(start, slash - start));
    if (seg == "..") {
      if (!segments.empty() && segments.back() != "..") segments.pop_back();
      else if (!absolute) segments.push_back("..");
    } else if (!seg.empty() && seg != ".") {
      segments.push_back(seg);
    }
    if (slash == std::string_view::npos) break;
    start = slash + 1;
  }
  if (absolute) {
    std::string out = "/";
    for (std::size_t i = 0; i < segments.size(); ++i) {
      if (i != 0) out.push_back('/');
      out += segments[i];
    }
    return out;
  }
  if (segments.empty()) return ".";
  std::string out;
  for (std::size_t i = 0; i < segments.size(); ++i) {
    if (i != 0) out.push_back('/');
    out += segments[i];
  }
  return out;
}
[[nodiscard]] Json opaque_function() { return Json::object({{"$opaque", Json::string("function")}}); }
[[nodiscard]] Json text_pair(std::string_view en, std::string_view zh) {
  Json::Object out;
  out.emplace_back("en", Json::string(std::string(en)));
  out.emplace_back("zh", Json::string(std::string(zh)));
  return Json::object(std::move(out));
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> builtinPlugin(const cppan::Json& id) {
  if (!id.is_string()) return Json::object({{"$opaque", Json::string("undefined")}});
  for (const Meta& row : TABLE) {
    if (id.as_string() != row.id) continue;
    Json::Object out;
    out.emplace_back("id", Json::string(row.id));
    out.emplace_back("configKey", Json::string(row.key));
    out.emplace_back("title", text_pair(row.title_en, row.title_zh));
    out.emplace_back("description", text_pair(row.description_en, row.description_zh));
    out.emplace_back("enabled", opaque_function());
    out.emplace_back("write", opaque_function());
    return Json::object(std::move(out));
  }
  return Json::object({{"$opaque", Json::string("undefined")}});
}
[[nodiscard]] cppan::Result<std::string> sharedPluginStatePath(std::string_view home) {
  std::string combined(home);
  if (!combined.empty()) combined.push_back('/');
  combined += ".dsh-pi/builtin-plugins.json";
  return normalize_posix(combined);
}
[[nodiscard]] cppan::Result<cppan::Json> emptySharedPlugins() {
  Json::Object out;
  out.emplace_back("enabled", Json::object({{"$opaque", Json::string("Set")}}));
  out.emplace_back("disabled", Json::object({{"$opaque", Json::string("Set")}}));
  return Json::object(std::move(out));
}
[[nodiscard]] bool is_undefined_marker(const cppan::Json& value) {
  if (!value.is_object() || value.as_object().size() != 1) return false;
  const cppan::Json* marker = value.find("$opaque");
  return marker != nullptr && marker->is_string() && marker->as_string() == "undefined";
}
[[nodiscard]] const cppan::Json* builtinPluginFast(const cppan::Json& id) {
  if (!id.is_string()) return nullptr;
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = builtinPlugin(id);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return is_undefined_marker(storage) ? nullptr : &storage;
}
[[nodiscard]] std::string_view sharedPluginStatePathFast(std::string_view home) {
  if (home.empty()) return ".dsh-pi/builtin-plugins.json";
  static thread_local std::string storage;
  const cppan::Result<std::string> built = sharedPluginStatePath(home);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] const cppan::Json* emptySharedPluginsFast() {
  static const cppan::Json value = []() {
    const cppan::Result<cppan::Json> built = emptySharedPlugins();
    return built.has_value() ? *built : cppan::Json::object();
  }();
  return &value;
}
}  // namespace builtin_plugins
