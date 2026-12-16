# Product

<!-- impeccable:product-schema 1 -->

## Platform

Debian 13, Xfce and a browser desktop. The browser VM boots a real 64-bit Debian kernel in a tab. The computer and hypervisor editions boot Debian directly.

## Stack

React and TypeScript, selected by the user. The portable target uses esbuild and a Node packager. Docker and VMware are additional targets.

## Users

People working with autonomous agents in a personal operating environment. The first user wants direct access in a browser and the ability to run jobs outside it.

## Product Purpose

Use a common command vocabulary for human and agent actions. Tasks own their progress and results. Documents refer to reusable objects whose updates appear across views. A real Linux guest must run commands in the browser.

## Constraints

The 64-bit browser desktop downloads packages during setup through a local network relay. The separate portable preview can run offline. No model provider or account is assumed.
