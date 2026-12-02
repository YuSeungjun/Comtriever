const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');

class InteractionMonitor {
  constructor(executable, sample) {
    this.executable = executable;
    this.sample = sample;
  }

  start() {
    if (this.timer || process.platform !== 'darwin') return;
    // One outstanding request at a time, including when the focused app is slow.
    const poll = () => {
      if (!this.child) {
        if (Date.now() < this.retryAt) return;
        const child = spawn(this.executable, [String(process.pid), '--interaction'], { stdio: ['pipe', 'pipe', 'ignore'] });
        this.child = child;
        const close = () => {
          if (this.child !== child) return;
          this.child = null;
          this.retryAt = Date.now() + 3000;
          child.kill();
          this.pending = 0;
          this.sample({ trusted: null, fileDrag: false });
        };
        child.once('exit', close);
        child.once('error', close);
        child.stdin.on('error', close);
        createInterface({ input: child.stdout }).on('line', line => {
          if (this.child !== child) return;
          this.pending = 0;
          try { this.sample(JSON.parse(line)); } catch { close(); }
        });
      }
      if (this.pending) {
        if (Date.now() - this.pending > 2500) this.child.kill();
        return;
      }
      this.pending = Date.now();
      this.child.stdin.write(this.typing ? 'typing\n' : 'drag\n');
    };
    this.timer = setInterval(poll, 125);
    poll();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
    const child = this.child;
    this.child = null;
    this.pending = 0;
    child?.stdin.end();
    child?.kill();
  }
}

function overlapsTyping(body, target) {
  return target && body.x < target.x + target.width && body.x + body.width > target.x
    && body.y < target.y + target.height && body.y + body.height > target.y;
}

// Evaluate the seated silhouette in each arrival direction before choosing a side.
function dodgeOptions(x, forwardLeft, mirroredRight, target, limits) {
  const gap = 18;
  return [
    { direction: -1, x: Math.min(x - 1, Math.floor(target.x - gap - mirroredRight)) },
    { direction: 1, x: Math.max(x + 1, Math.ceil(target.x + target.width + gap - forwardLeft)) },
  ].filter(p => p.x >= limits.left && p.x <= limits.right)
    .sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x));
}

module.exports = { InteractionMonitor, overlapsTyping, dodgeOptions };
