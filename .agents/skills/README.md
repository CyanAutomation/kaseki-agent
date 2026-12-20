# Kaseki Agent Skills Index

This directory contains specialized domain knowledge skills for kaseki-agent operations, troubleshooting, and optimization.

## Quick Navigation

- [All Skills by Domain](#skills-by-domain)
- [Decision Tree: Which Skill Do I Need?](#decision-tree-which-skill-do-i-need)
- [Skill Interconnections](#skill-interconnections)
- [Skill Metadata Reference](#skill-metadata-reference)

---

## Skills by Domain

### 🔧 Troubleshooting & Diagnosis

| Skill | Description | Trigger Keywords |
| --- | --- | --- |
| **[workflow-diagnosis](workflow-diagnosis/SKILL.md)** | Diagnosing kaseki run failures and interpreting artifacts | failure diagnosis, exit codes, troubleshooting, debug kaseki run |
| **[result-report-analysis](result-report-analysis/SKILL.md)** | Interpreting kaseki-report output and artifact metrics | kaseki-report, metrics, timings, performance baselines |

### ⚙️ Configuration & Setup

| Skill | Description | Trigger Keywords |
| --- | --- | --- |
| **[environment-configuration](environment-configuration/SKILL.md)** | Deployment setup guidance and pointers to the canonical environment reference | env vars, configuration, settings, API key setup |
| **[quality-gate-config](quality-gate-config/SKILL.md)** | Defining and validating quality gates for kaseki runs | allowlist, diff size limits, file restrictions, quality gates |
| **[prompt-engineering](prompt-engineering/SKILL.md)** | Composing, testing, and validating TASK_PROMPT for agent runs | task prompt, prompt design, security review, prompt testing |

### 🚀 Deployment & Operations

| Skill | Description | Trigger Keywords |
| --- | --- | --- |
| **[docker-image-management](docker-image-management/SKILL.md)** | Managing base images, Pi CLI versions, and multi-arch builds | Docker image, Node.js version, Pi CLI upgrade, multi-arch builds |
| **[distributed-deployment](distributed-deployment/SKILL.md)** | Deploying kaseki-agent across multiple hosts, regions, and cloud platforms | Kubernetes, multi-region, distributed deployment, load balancing |

### 📊 Performance & Cost

| Skill | Description | Trigger Keywords |
| --- | --- | --- |
| **[performance-tuning](performance-tuning/SKILL.md)** | Optimization strategies for execution speed, cost, and resource usage | performance optimization, timeout tuning, resource usage |
| **[cost-optimization](cost-optimization/SKILL.md)** | Token usage, budgeting, and cost analysis for deployments | cost analysis, token usage, budget, pricing |
| **[dependency-cache-optimization](dependency-cache-optimization/SKILL.md)** | Understanding and optimizing the 4-layer npm dependency caching strategy | npm caching, dependency optimization, build speed |

### 🔄 CI/CD & Integration

| Skill | Description | Trigger Keywords |
| --- | --- | --- |
| **[ci-cd-integration](ci-cd-integration/SKILL.md)** | Integrating kaseki-agent into CI/CD platforms for automated code changes | GitHub Actions, GitLab CI, Jenkins, pipeline integration |
| **[test-automation](test-automation/SKILL.md)** | Testing kaseki-agent behavior changes and adding new test coverage | unit tests, integration tests, Jest, test patterns |

### 🛠️ Code Analysis & Design

| Skill | Description | Trigger Keywords |
| --- | --- | --- |
| **[fallow](fallow/SKILL.md)** | Codebase intelligence for JavaScript/TypeScript (dead code, duplication, complexity) | code health, unused code, circular dependencies, code duplication, complexity |
| **[frontend-design](frontend-design/SKILL.md)** | Opt-in guidance for focused, accessible HTML prototypes and visual demos | HTML prototypes, mockups, interactive demos, design exploration |
| **[modern-web-guidance](modern-web-guidance/SKILL.md)** | Google Chrome guidance for browser UI, accessibility, and compatibility | HTML, CSS, client-side JavaScript, browser UI |

---

## Decision Tree: Which Skill Do I Need?

### 🚨 I Have a Problem

```
My kaseki run failed
└─> Start with: workflow-diagnosis
    └─> Failed validation? → test-automation
    └─> Allowlist violation? → quality-gate-config
    └─> Empty diff? → prompt-engineering
    └─> Timeout? → performance-tuning or dependency-cache-optimization
    └─> Provider error (exit 88)? → environment-configuration

My kaseki run is too slow
└─> Start with: performance-tuning
    └─> npm ci is slow? → dependency-cache-optimization
    └─> Validation is slow? → test-automation

My kaseki runs are too expensive
└─> Start with: cost-optimization
    └─> Need to reduce token usage? → prompt-engineering
    └─> Need to optimize model selection? → environment-configuration

My deployment/infrastructure has issues
└─> Start with: distributed-deployment
    └─> Docker image issues? → docker-image-management
    └─> CI/CD pipeline issues? → ci-cd-integration
```

### 🎯 I Want to Set Up Something

```
Setting up kaseki-agent for the first time
└─> Start with: environment-configuration
    └─> Also review: quality-gate-config, prompt-engineering

Integrating into CI/CD pipeline
└─> Start with: ci-cd-integration
    └─> Also review: quality-gate-config, cost-optimization

Deploying to production
└─> Start with: distributed-deployment
    └─> Also review: docker-image-management

Writing a new task prompt
└─> Start with: prompt-engineering
    └─> Also review: quality-gate-config, cost-optimization
```

### 📈 I Want to Improve Performance/Cost

```
Optimize execution speed
└─> Start with: performance-tuning
    └─> npm/build is slow? → dependency-cache-optimization
    └─> Validation is slow? → test-automation
    └─> Agent times out? → prompt-engineering

Reduce costs
└─> Start with: cost-optimization
    └─> Model selection? → environment-configuration
    └─> Token usage? → prompt-engineering

Analyze code quality
└─> Start with: fallow
```

### 🔍 I Need to Understand Something

```
Interpreting run results
└─> Start with: result-report-analysis
    └─> Failure diagnosis? → workflow-diagnosis

Understanding configuration options
└─> Start with: environment-configuration
    └─> Quality gates? → quality-gate-config

Understanding how caching works
└─> Start with: dependency-cache-optimization
```

---

## Skill Interconnections

The skills form a knowledge graph with cross-references. Central "hub" skills that connect to many others:

### Hub Skills (High Connectivity)

**workflow-diagnosis** (connects to 10 skills)

- Primary troubleshooting entry point
- References: prompt-engineering, quality-gate-config, test-automation, docker-image-management, dependency-cache-optimization, result-report-analysis, ci-cd-integration, distributed-deployment, environment-configuration

**environment-configuration** (connects to 7 skills)

- Central configuration reference
- References: cost-optimization, performance-tuning, docker-image-management, distributed-deployment, ci-cd-integration, quality-gate-config

### Skill Clusters

**Quality & Validation Cluster**:

- quality-gate-config ↔ prompt-engineering
- quality-gate-config ↔ workflow-diagnosis
- quality-gate-config ↔ performance-tuning
- quality-gate-config ↔ environment-configuration

**Performance Cluster**:

- performance-tuning ↔ cost-optimization
- performance-tuning ↔ dependency-cache-optimization
- performance-tuning ↔ environment-configuration

**Deployment Cluster**:

- distributed-deployment ↔ docker-image-management
- distributed-deployment ↔ environment-configuration

**Testing Cluster**:

- test-automation ↔ workflow-diagnosis
- test-automation ↔ docker-image-management

---

## Skill Metadata Reference

Repository-maintained skills use this YAML frontmatter structure. `activation` is
optional and should be `explicit` for skills that must only load when requested.
Imported skills may also carry source-specific metadata:

```yaml
---
name: skill-name                    # Matches directory name
description: One-line description   # Concise purpose statement
tags: [tag1, tag2, ...]            # Categorization (kaseki, domain, tech)
relatedSkills: [skill1, skill2]    # Cross-references to other skills
activation: explicit               # Optional opt-in behavior
---
```

### Standard Tags

| Tag | Used By | Purpose |
| --- | --- | --- |
| `kaseki` | All internal skills | Core kaseki-agent functionality |
| `troubleshooting` | workflow-diagnosis | Diagnostic and debugging |
| `configuration` | environment-configuration, quality-gate-config | Setup and config |
| `deployment` | docker-image-management, distributed-deployment | Operations and deployment |
| `optimization` | performance-tuning, cost-optimization, dependency-cache-optimization | Performance and cost |
| `testing` | test-automation | Quality assurance |
| `ci-cd` | ci-cd-integration, docker-image-management | Continuous integration |

### External Skills

Three skills are maintained as external or independently sourced integrations:

- **fallow**: MIT-licensed tool by Bart Waardenburg (skill version v1.0.0; upstream source is recorded in `skills-lock.json`)
- **frontend-design**: Explicitly activated prototype guidance. The repository version is self-contained and does not require the upstream skill's omitted assets or reference files.

- **modern-web-guidance**: Browser UI guidance from Google Chrome; the source is recorded in `skills-lock.json`. Two bundled guides use GitHub-compatible anchors in place of upstream heading attributes.

External skills are opt-in and should be loaded only when a user explicitly requests that
domain. They are not part of the default Kaseki operations, troubleshooting, or deployment
workflow.

Imported skills may include source-specific frontmatter fields, for example:

```yaml
license: MIT
metadata:
  author: ...
  version: ...
  homepage: ...
```

---

## Usage

### For Humans

Browse skills by domain or use the decision tree to find the right skill for your task. Each skill contains:

- **Overview**: When to use, key concepts
- **Detailed Content**: Step-by-step guidance, examples, commands
- **Related Skills**: Cross-references to complementary topics
- **Examples**: Runnable code snippets, config templates

### For AI Agents

The repository does not define an automatic keyword registry. Use this index to
select a skill when the task matches its scope, and consult the host agent's
documentation for automatic skill discovery. `AGENTS.md` points agents to this
directory but does not register individual skills.

**Activation**: Treat `activation: explicit` as opt-in guidance. For other
skills, load only when their stated use cases match the task.

**Cross-Reference Navigation**: When a skill references another skill (via `relatedSkills` field or inline links), the agent can follow these references to gather comprehensive context.

---

## Maintenance

### Adding a New Skill

1. Create directory: `.agents/skills/<skill-name>/`
2. Create SKILL.md with standard frontmatter
3. Add related skills to connect it to the knowledge graph
4. Update this README.md to list the new skill in the appropriate domain
5. Update `AGENTS.md` only when repository-wide instructions change; it is not a skill registry.

### Updating Cross-References

All `relatedSkills` entries should be reciprocal (if A lists B, B should list A). Use this command to audit cross-references:

```bash
grep -r "relatedSkills:" .agents/skills/*/SKILL.md
```

### Validation Checklist

- [ ] YAML frontmatter is valid
- [ ] All `relatedSkills` entries point to existing skills
- [ ] Skill name in frontmatter matches directory name
- [ ] Skill is listed in this README.md
- [ ] Examples use correct file paths relative to workspace
- [ ] No external URLs (except standard registries: npm, docker.io, GitHub)

---

## Summary Statistics

| Metric | Value |
| --- | --- |
| **Total Skills** | 15 |
| **Internal Skills** | 12 |
| **External Skills** | 3 (fallow, frontend-design, modern-web-guidance) |

---

**Last Updated**: 2026-10-24
**Skill Schema Version**: 1.1
