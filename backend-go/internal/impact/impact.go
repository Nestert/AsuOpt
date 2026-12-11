// Package impact calculates a read-only, evidence-based change preview.
package impact

import "errors"

type ObjectKey struct { Kind string `json:"kind"`; ID int64 `json:"id"` }
type Object struct { Key ObjectKey `json:"key"`; Fields map[string]string `json:"fields"` }
type Snapshot struct { ProjectID int64 `json:"projectId"`; ID string `json:"id"`; Objects []Object `json:"objects"` }
type Document struct { ID int64 `json:"id"`; VersionID int64 `json:"versionId"`; ProjectID int64 `json:"projectId"`; Title string `json:"title"` }
type Link struct { ID string `json:"id"`; ProjectID int64 `json:"projectId"`; DocumentID int64 `json:"documentId"`; VersionID int64 `json:"versionId"`; Object ObjectKey `json:"object"`; Field string `json:"field"`; Scope string `json:"scope"`; Evidence string `json:"evidence"`; Confirmed bool `json:"confirmed"` }
type Coverage struct { ProjectID int64 `json:"projectId"`; DocumentID int64 `json:"documentId"`; VersionID int64 `json:"versionId"`; Object ObjectKey `json:"object"`; Field string `json:"field"`; BeforeID string `json:"beforeId"`; AfterID string `json:"afterId"`; Scopes []string `json:"scopes"`; ExpectedLinkIDs []string `json:"expectedLinkIds"`; Complete bool `json:"complete"` }
type Change struct { Object ObjectKey `json:"object"`; Field string `json:"field"`; Before *string `json:"before"`; After *string `json:"after"`; Scopes []string `json:"scopes"` }
type State string
const ( Review State="review_required"; Incomplete State="verify_incomplete"; Clear State="not_affected_within_reviewed_scope" )
type Cause struct { Change Change `json:"change"`; Links []Link `json:"links"`; State State `json:"state"` }
type Row struct { Document Document `json:"document"`; State State `json:"state"`; Causes []Cause `json:"causes"` }
type Counts struct { Review int `json:"review"`; Incomplete int `json:"incomplete"`; Clear int `json:"clear"` }
type Result struct { Changes []Change `json:"changes"`; Rows []Row `json:"rows"`; Counts Counts `json:"counts"` }

func Compare(a,b Snapshot, docs []Document, links []Link, coverage []Coverage)(Result,error){
 return Result{},errors.New("change preview not implemented")
}
