#!/usr/bin/env bash
# GitOps phase: change what Git says should run, then wait until Argo CD has made it true.
# Usage: gitops-release.sh <environment> <tag> <release.yaml>
#        gitops-release.sh <environment> --previous
set -euo pipefail
environment="$1"; tag="$2"; settings="${3:-}"
source_dir="$PWD"; work="$(mktemp -d)"; folder="environments/$environment"

git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"

if git fetch origin gitops 2>/dev/null; then
  git worktree add --detach "$work" FETCH_HEAD
else
  # First run: create the branch with nothing in it.
  git worktree add --detach "$work"
  git -C "$work" checkout --orphan gitops-new
  git -C "$work" rm -rfq .
fi

if [ "$tag" = "--previous" ]; then
  previous=$(git -C "$work" log --format=%H -n 2 -- "$folder" | sed -n 2p)
  [ -n "$previous" ] || { echo "No earlier version of $environment in Git"; exit 1; }
  git -C "$work" restore --source "$previous" --staged --worktree -- "$folder"
  message="$environment: roll back"
else
  # Each environment has its own copy of the chart, so a chart change is promoted step by step too.
  rm -rf "${work:?}/$folder"; mkdir -p "$work/$folder"
  cp -r "$source_dir/helm/shopflow/." "$work/$folder/"
  cp "$source_dir/$settings" "$work/$folder/release.yaml"
  message="$environment: release ${tag::7}"
fi

git -C "$work" add -A
git -C "$work" diff --cached --quiet || git -C "$work" commit -m "$message"
# Another environment may have pushed meanwhile, so retry on top of its commit.
for attempt in 1 2 3; do
  git -C "$work" push origin HEAD:refs/heads/gitops && break
  [ "$attempt" -lt 3 ] || exit 1
  git -C "$work" fetch origin gitops && git -C "$work" rebase FETCH_HEAD
done

wanted=$(sed -nE 's/.*tag: "([0-9a-f]+)".*/\1/p' "$work/$folder/release.yaml")
echo "Waiting for Argo CD to roll out ${wanted::7} to $environment"
for service in frontend user-service product-service order-service; do
  for _ in $(seq 60); do
    image=$(kubectl -n "$environment" get deployment "$service" -o jsonpath='{.spec.template.spec.containers[0].image}' 2>/dev/null || true)
    [[ "$image" == *":$wanted" ]] && break
    sleep 5
  done
  [[ "$image" == *":$wanted" ]] || { echo "Argo CD did not apply $service within 5 minutes"; exit 1; }
  kubectl -n "$environment" rollout status "deployment/$service" --timeout=5m
done
