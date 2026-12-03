import { availableTransformers } from './transformers';
import { TransformContext } from './transformers/types';

const byName = new Map(availableTransformers.map((transformer) => [transformer.name, transformer]));

export const transformContent = async (ctx: TransformContext): Promise<string> => {
  const current = { ...ctx };
  for (const name of ctx.transformers) {
    const transformer = byName.get(name);
    if (!transformer) continue;
    try {
      if (transformer.enabled && !transformer.enabled(current)) continue;
      const result = transformer.transform(current);
      current.content = typeof result === 'string' ? result : await result;
    } catch (error) {
      console.warn(`Error in transformer ${name}:`, error);
    }
  }
  return current.content;
};
