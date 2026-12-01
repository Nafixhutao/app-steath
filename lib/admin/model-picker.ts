import type { PickerModel } from "@/components/ui/model-picker";
import type { AssistantModel } from "@/lib/platform/assistant/types";

/**
 * What the chat's model picker shows. There is only one active provider, so
 * every model in the catalog belongs to it. The id's first segment is the
 * vendor namespace (`deepseek/...`), not the provider, and filtering by it
 * would hide every other vendor the gateway serves.
 */
export function pickerModelsOf(models: AssistantModel[]): PickerModel[] {
  return models
    .filter((entry) => entry.tools)
    .map((entry) => {
      const [head, ...rest] = entry.id.split("/");
      const name = rest.length > 0 ? rest.join("/") : entry.id;
      const provider = rest.length > 0 ? head : "Provider";
      // The group heading already carries the vendor; dropping it from the
      // name leaves room for the suffix that decides whether a model is free.
      const displayName =
        rest.length > 0 && name.startsWith(`${head}-`) ? name.slice(head.length + 1) : name;
      const capabilities: NonNullable<PickerModel["capabilities"]> = [];
      if (entry.tools) capabilities.push("tools");
      if (entry.vision) capabilities.push("vision");
      if (entry.reasoning) capabilities.push("reasoning");
      return {
        id: entry.id,
        name: displayName,
        provider,
        speed: entry.outputSpeed ?? 0,
        speedKnown: (entry.outputSpeed ?? 0) > 0,
        price: entry.price ?? { input: 0, output: 0 },
        priceKnown: Boolean(entry.price),
        context: entry.contextWindow,
        capabilities,
      };
    });
}

/** The vendor segment the picker starts filtered by, e.g. `deepseek`. */
export function modelVendor(model: string): string {
  const [head, ...rest] = model.split("/");
  return rest.length > 0 ? head : "";
}
