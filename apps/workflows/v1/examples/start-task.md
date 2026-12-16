---
template: workflow
workflow: start-task
title: Start task
description: Run a development task end to end, from Jira In Progress to Jira Code Review, one small deployable step at a time.
strictness: strict
updated: 2026-11-29T00:00:00Z
---

# Start task {#start-task}

Drive a task through the boxes below. A `gate` stops until its check passes.

**Rules**
- [R1] Never run a sensitive command without asking: `php artisan migrate`, `git push`, deleting files or branches, `git reset --hard`, anything touching a shared DB or external service.
- [R2] On every answer, move the item from `open-questions.md` / `open-decisions.md` to `close-questions.md` / `close-decisions.md` (with the answer), and update `implementation-plan.md` and the draw.io file if the answer affects them.
- [R3] Keep replies short. Give examples or diagrams only when the user asks.
- [R4] Discuss one thing at a time.
- [R5] Ask questions one by one, each with options (recommended option first). Questions are optional.
- [R6] Follow the global and project agent instructions (`AGENTS.md`): commit and branch formats, no co-author lines, DTO rules.
- [R7] Show every command the user may need to run in its own fenced `bash` block, one command per block.

**Inputs**
- `jira` Jira task link (optional)
- `task` What the task is, in the user's words

**Outputs**
- `branch` The task branch, with one commit per plan step
- `docs` `doc/dev-tasks/{taskName}/`

**Notes**
- Resuming: if `doc/dev-tasks/{taskName}/` already exists, read it, report the first unchecked step in `implementation-plan.md` and continue from #step-loop.

**References**
- file: `AGENTS.md`
- skill: `draw-erd`

## Setup `group` {#setup}

Once per task.

### Jira → In Progress {#jira-start}
> strictness: guide

Ask whether there is a Jira task. If yes, read the issue and move it to **In Progress**.

**Done when**
- The issue is In Progress, or the user said there is no Jira task.

### Branch `gate` {#branch}
> check: human

Propose `<improve|feature|fix-bug>/<YYYY-MM-DD>_<brief_description>`. If the current branch is not `master`, ask whether to branch from it or from `master`. Create the branch only after approval.

**Outputs**
- `branch` The branch name

### Read the rules {#read-rules}
> agent: subagent explorer · strictness: guide

Read the project `AGENTS.md` and the `README.md` / `AGENTS.md` of every folder the task will touch.

**Outputs**
- `rules` A short list of the rules that apply to this task

### Upload files {#upload}
> strictness: guide

Ask the user for files to share (screenshots, specs, sample data, designs). Optional.

### Task docs `group` {#task-docs}

**Outputs**
- `docs` `doc/dev-tasks/{taskName}/`

#### Write the docs {#write-docs}

Create `doc/dev-tasks/{taskName}/` (not `doc/tasks/`) with `spec.md`, `context.md`, `open-questions.md`, `close-questions.md`, `open-decisions.md`, `close-decisions.md`, and `glossary.md` only if useful.

#### Ask the questions and decisions {#ask-docs}

Ask every open question, then every open decision.

**Done when**
- `open-questions.md` and `open-decisions.md` are empty, or the user skipped what is left.

### Other questions {#other-questions}
> strictness: guide

Ask anything still unclear, one by one, with options.

### Implementation plan `gate` {#plan}
> check: human

Write `doc/dev-tasks/{taskName}/implementation-plan.md`: numbered steps, sub-steps allowed (`1-a`, `1-b`). Each line: goal, files touched, migration yes/no, status checkbox `[ ]`.

**Rules**
- [R8] Each step is small, simple and deployable on its own (one commit).

**Outputs**
- `steps` The list of plan steps

**Go to**
- #ask-docs when the plan raises new questions

## Step loop `group` {#step-loop}
> strictness: strict · repeat: for each #plan.steps

One pass per plan step.

### Draw.io diagrams {#diagrams}
> strictness: guide

Create or update `doc/dev-tasks/{taskName}/{taskName}.drawio` with the `decisions` tab, and only if needed `erd`, `permissions`, `class-diagram`, `sequence-diagram`, `state-machine`.

**References**
- skill: `draw-erd`

### Pick step `gate` {#pick-step}
> check: human

Ask which step to start, recommending the next unchecked one.

### Implement {#implement}

Implement only the chosen step. Write migrations, never run them (R1).

### Review `gate` {#review}
> agent: subagent reviewer · effort: medium · check: subagent

Review the diff of this step against the project rules and `spec.md`. Fix the findings and run the review again until it has no real objections. Tell the user briefly what was fixed.

**Go to**
- #implement when the review has real objections

### Your feedback `gate` {#feedback}
> check: human

Ask the user for feedback on the implementation and apply the changes.

**Go to**
- #implement when the user asks for changes

### Start testing? `gate` {#start-testing}
> check: human

Give a short brief of what will be tested and how, then ask to start.

### Tests `gate` {#tests}
> agent: subagent tester · effort: medium · check: subagent, auto

Write and run the tests for this step. Fix failures and run again until they pass.

**Done when**
- All the tests of this step pass.

**Go to**
- #implement when a failure needs a code change

### Final feedback {#final-feedback}

Short summary of the step: what changed, the tests, anything left.

### Docs `group` {#docs}
> strictness: guide · mode: parallel

#### Swagger {#swagger}

Only if an API changed: derive the OpenAPI attributes from the real inputs and outputs.

**References**
- skill: `generate-api-swagger`

#### Folder READMEs {#readmes}

Update the `README.md` of every folder touched, and the parent index if a folder was added or renamed.

#### Domain docs {#domain-docs}

Document the domain under `doc/{domain}/*`: behaviour, rules, flows (Mermaid).

### Pint `gate` {#pint}
> check: auto

Run `./vendor/bin/pint --dirty`.

### Mark step done {#mark-done}

Tick the step in `implementation-plan.md`, so a new session knows where to continue.

### Commit `gate` {#commit}
> check: human

Propose `<improve|feature|fix-bug> || <area> || <description>` (check `git log`), no co-author line. Commit after approval.

**Rules**
- [R9] Never push.

## Finish `group` {#finish}

### Jira → Code Review `gate` {#jira-review}
> check: human

Ask whether to move the task to Code Review. If yes, ask for the PR URL (the user pushes and opens the PR), move the issue and add a comment: PR link, what changed, key files, migrations not yet run and deploy notes, branch and commits.

<!-- workflow-layout
{
  "version": 1,
  "direction": "DOWN",
  "pinned": {},
  "collapsed": []
}
-->
