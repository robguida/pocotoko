---
name: model-routing
description: Choose a model and reasoning effort before an authorized helper call, or when the user asks for routing guidance.
---

# Choose a model and effort

Size work by the consequence of a wrong answer and how easily the result can be checked. A file lookup or a mechanical edit can use a lighter model. Use a general-purpose model for implementation against clear requirements. Give architecture choices, ambiguous defects and consequential reviews a stronger reasoning model and explicit verification.

Use only the models and effort settings available in this client. When the user or project has authorized delegation and the host exposes per-agent controls, choose the model and effort on the helper call. Keep the main conversation on its selected model. When only the user controls the model picker, give the recommendation in chat. If the result is inconsistent or incomplete, repeat the relevant check with stronger reasoning.

For OpenAI API prompt caching, place stable instructions and tool definitions before changing task inputs. Shared prefixes can be reused automatically on supported models. ChatGPT manages its own context. Report cache activity only when the host supplies usage data.
