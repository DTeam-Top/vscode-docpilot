import { expect } from 'chai';
import { extractMermaid } from '../../../../chat/processingStrategies';

const BODY = 'mindmap\n  root((Paper))\n    Introduction';

describe('extractMermaid', () => {
  it('extracts from a ```mermaid fence', () => {
    expect(extractMermaid(`Here it is:\n\`\`\`mermaid\n${BODY}\n\`\`\`\nDone.`)).to.equal(BODY);
  });

  it('extracts from a bare ``` fence', () => {
    expect(extractMermaid(`\`\`\`\n${BODY}\n\`\`\``)).to.equal(BODY);
  });

  it('strips an unclosed opening fence', () => {
    expect(extractMermaid(`\`\`\`\n${BODY}`)).to.equal(BODY);
  });

  it('strips a dangling closing fence', () => {
    expect(extractMermaid(`${BODY}\n\`\`\``)).to.equal(BODY);
  });

  it('returns unfenced Mermaid unchanged apart from trimming', () => {
    expect(extractMermaid(`  ${BODY}\n`)).to.equal(BODY);
  });
});
