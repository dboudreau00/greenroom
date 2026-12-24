package kube

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os/exec"
	"sort"
	"time"

	"github.com/dboudreau00/greenroom/internal/targets"
)

// ContextInfo is one context of the kubectl configuration.
type ContextInfo struct {
	Name      string `json:"name"`
	Namespace string `json:"namespace,omitempty"`
	Current   bool   `json:"current,omitempty"`
}

// Contexts lists the contexts kubectl knows. Without kubectl there are none.
func Contexts(ctx context.Context) ([]ContextInfo, error) {
	if _, err := exec.LookPath("kubectl"); err != nil {
		return nil, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "kubectl", "config", "view", "-o", "json")
	cmd.WaitDelay = time.Second
	targets.HideConsole(cmd)
	out, err := cmd.Output()
	if err != nil {
		return nil, fmt.Errorf("kubectl config view: %w", err)
	}
	var kc kubeconfig
	if err := json.Unmarshal(out, &kc); err != nil {
		return nil, fmt.Errorf("kubeconfig: %w", err)
	}
	var list []ContextInfo
	for _, c := range kc.Contexts {
		list = append(list, ContextInfo{Name: c.Name, Namespace: c.Context.Namespace, Current: c.Name == kc.CurrentContext})
	}
	return list, nil
}

// Namespaces lists the namespaces the credentials may see.
func (c *Client) Namespaces(ctx context.Context) ([]string, error) {
	var list struct {
		Items []map[string]any `json:"items"`
	}
	if err := c.do(ctx, http.MethodGet, "/api/v1/namespaces", nil, "", nil, &list); err != nil {
		return nil, err
	}
	var out []string
	for _, it := range list.Items {
		out = append(out, parseWorkload("", it).Name)
	}
	sort.Strings(out)
	return out, nil
}

// Workloads lists the deployments, statefulsets and daemonsets of a
// namespace.
func (c *Client) Workloads(ctx context.Context, ns string) ([]*Workload, error) {
	if ns == "" {
		ns = c.namespace
	}
	out := []*Workload{}
	for _, kind := range []string{"deployment", "statefulset", "daemonset"} {
		var list struct {
			Items []map[string]any `json:"items"`
		}
		if err := c.do(ctx, http.MethodGet, fmt.Sprintf("/apis/apps/v1/namespaces/%s/%ss", ns, kind), nil, "", nil, &list); err != nil {
			return nil, err
		}
		for _, it := range list.Items {
			out = append(out, parseWorkload(kind, it))
		}
	}
	return out, nil
}
