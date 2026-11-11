---
format: floe-landscape
version: 1
name: "AI Assistant Platform (radar demo)"
radar: GPT-6 Cyber=assess, OpenAPI=adopt, OWASP Top 10 for LLM Applications=adopt, OpenTelemetry GenAI semantic conventions=trial, ISO/IEC 42001=assess, NIST AI RMF=assess, C2PA=assess, Claude Fable 5.2=assess, DeepSeek V4.1=assess, Kimi K3.1=assess, Mistral Large 4=assess, Gemini 4 Carbon=assess, GPT-6 Sol=assess, Claude Sonnet 4.6=adopt, Claude Haiku 5.5=trial, GPT-4o=adopt, LangChain=adopt, LangGraph=trial, Semantic Kernel=trial, Model Context Protocol=trial, A2A=assess, Pinecone=adopt, pgvector=assess, Amazon Bedrock=adopt, vLLM=assess, Ollama=assess, OpenTelemetry=trial, NeMo Guardrails=trial, DSPy=assess
---

A fictional retailer's customer assistant: a chat assistant that answers questions, tracks orders and hands over to people, built over two years and still carrying some of its first choices. The radar in this file was last reviewed a year ago, so it is out of date on purpose: it is the demo landscape for radar-scout.

# Customer
type: actor
external: true

Shops online and asks the assistant for help.

- → [[Chat web app]] asks questions
  technologies: HTTPS

# Contact centre agent
type: actor

Takes over conversations the assistant hands on.

- → [[Agent workbench]] picks up handovers

# Assistant Platform
owner: Digital Assistant team
tags: ai, customer

Everything that answers customers automatically.

## Chat web app
technologies: React, TypeScript

The chat window on the website and in the app.

- → [[Assistant orchestrator]] sends messages
  interaction: async

## Assistant orchestrator
technologies: LangGraph, LangChain, OpenTelemetry

Runs each conversation as a graph of steps: classify, plan, call tools, check, answer.

- → [[Model gateway]] calls models
- → [[Knowledge retrieval]] looks up answers
- → [[Tool gateway]] calls tools
- → [[Observability]] sends traces
  technologies: OpenTelemetry

### Conversation planner
type: component
technologies: Claude Sonnet 5.5

Decides what to do next in a conversation.

### Triage classifier
type: component
technologies: Claude Haiku 5.5

Sorts each message by intent and urgency.

### Guardrails
type: component
technologies: NeMo Guardrails

Checks inputs and answers against policy.

### Prompt optimiser
type: component
status: future
technologies: DSPy

Tunes prompts against the evaluation set.

## Knowledge retrieval
technologies: LangChain, Cohere Rerank

Finds and ranks help articles and policies for an answer.

- → [[Vector index]] searches
- → [[Embeddings store]] searches
- → [[Knowledge base CMS]] reads articles

## Vector index
type: store
technologies: Pinecone

Embeddings of every help article.

## Embeddings store
type: store
status: future
technologies: PostgreSQL, pgvector

The planned replacement for the vector index, next to the rest of the data.

## Tool gateway
technologies: Model Context Protocol, A2A

Exposes order, returns and account tools to the assistant, and talks to partner agents.

- → [[Order management]] reads orders, books returns

## Model gateway
technologies: Amazon Bedrock, Claude Sonnet 4.6

One place to call models, with keys, quotas and logging.

## On-prem inference
status: future
technologies: vLLM, Llama 4, Qwen

A self-hosted option for workloads that must stay in our own data centre.

## Developer sandbox
technologies: Ollama

Local models for developers.

## Legacy FAQ bot
status: deprecated
technologies: Semantic Kernel, GPT-4o, Azure OpenAI

The first assistant. Still answers the store-locator and opening-hours questions.

## Agent workbench
technologies: Claude Agent SDK, OpenAI Agents SDK

Where contact centre agents see a handed-over conversation, with an assistant to help them.

- → [[Assistant orchestrator]] reads the conversation

# Order management
technologies: Java

Orders, returns and refunds.

# Knowledge base CMS
external: true

Where help articles are written.

# Observability
external: true
technologies: OpenTelemetry

Traces, metrics and logs for every service.
