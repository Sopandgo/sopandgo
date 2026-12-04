package api

import (
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/sopandgo/sopandgo/backend/internal/sop"
)

// handleAddAsset: Uploads a binary file (multipart/form-data)
func (s *Server) handleAddAsset(w http.ResponseWriter, r *http.Request) {
	sopID := r.PathValue("sopID")
	if sopID == "" {
		http.Error(w, "missing sopID", http.StatusBadRequest)
		return
	}

	// Limit upload size (e.g., 20MB)
	if err := r.ParseMultipartForm(20 << 20); err != nil {
		writeJSONError(w, http.StatusBadRequest, "multipart_invalid",
			"File too large (over 20 MB) or the upload was interrupted. Try a smaller file or retry.")
		return
	}

	file, header, err := r.FormFile("file")
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "missing_file", "No file was sent. Choose a file and try again.")
		return
	}
	defer file.Close()

	content, err := io.ReadAll(file)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "read_failed", "Could not read the uploaded file. Please try again.")
		return
	}

	actorID := GetUserID(r.Context())

	assetID, err := s.sopService.AddAsset(sopID, header.Filename, content, &actorID)
	if err != nil {
		switch {
		case errors.Is(err, sop.ErrSOPArchived):
			writeSOPArchived(w)
		case errors.Is(err, sop.ErrAssetExists):
			writeKindJSON(w, err, "asset_exists",
				`A file named "`+header.Filename+`" already exists for this SOP. Rename the file or remove the existing asset first.`)
		case errors.Is(err, sop.ErrInvalidAssetFilename):
			writeKindJSON(w, err, "invalid_asset_filename",
				"That file name is not allowed. Use a simple file name without folders or \"..\" (e.g. diagram.png).")
		default:
			writeJSONError(w, http.StatusInternalServerError, "upload_failed", "Could not save the file. Please try again.")
		}
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode(map[string]string{"id": assetID})
}

// handleGetAsset returns the metadata (path, hash, created_at) but NOT the content
func (s *Server) handleGetAsset(w http.ResponseWriter, r *http.Request) {
	sopID := r.PathValue("sopID")
	if sopID == "" {
		http.Error(w, "missing sopID", http.StatusBadRequest)
		return
	}

	assetID := r.PathValue("assetID")
	if assetID == "" {
		http.Error(w, "missing assetID", http.StatusBadRequest)
		return
	}

	// Call service layer to get metadata
	asset, err := s.sopService.GetAssetByID(assetID)
	if err != nil {
		// You might want to check if err is "sql.ErrNoRows" to return 404
		http.Error(w, "Asset not found", http.StatusNotFound)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(asset)
}

// handleListAssets: Returns JSON list of assets for a SOP
func (s *Server) handleListAssets(w http.ResponseWriter, r *http.Request) {
	sopID := r.PathValue("sopID")
	if sopID == "" {
		http.Error(w, "missing sopID", http.StatusBadRequest)
		return
	}

	assets, err := s.sopService.GetAssetsBySOPID(sopID)
	if err != nil {
		http.Error(w, "Failed to list assets", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(assets)
}

// handleDownloadAsset: Streams the file content.
func (s *Server) handleDownloadAsset(w http.ResponseWriter, r *http.Request) {
	sopID := r.PathValue("sopID")
	if sopID == "" {
		http.Error(w, "missing sopID", http.StatusBadRequest)
		return
	}

	assetID := r.PathValue("assetID")
	if assetID == "" {
		http.Error(w, "missing assetID", http.StatusBadRequest)
		return
	}

	absPath, err := s.sopService.GetAssetPath(assetID)
	if err != nil {
		http.Error(w, "Asset not found", http.StatusNotFound)
		return
	}

	setAssetHeaders(w.Header(), filepath.Base(absPath))
	http.ServeFile(w, r, absPath)
}

// inlineAssetTypes are the only uploads a browser may show as they are. The
// type comes from this list, never from the system's MIME table or the content.
var inlineAssetTypes = map[string]string{
	".avif": "image/avif",
	".bmp":  "image/bmp",
	".gif":  "image/gif",
	".jpeg": "image/jpeg",
	".jpg":  "image/jpeg",
	".pdf":  "application/pdf",
	".png":  "image/png",
	".webp": "image/webp",
}

// setAssetHeaders decides what a browser may do with an uploaded file. Any type
// can be uploaded and it is served from the app's origin, so nothing that can
// carry script (HTML, SVG, XML, …) may open as a page there.
func setAssetHeaders(h http.Header, fileName string) {
	ext := strings.ToLower(filepath.Ext(fileName))

	contentType, disposition := inlineAssetTypes[ext], "inline"
	if contentType == "" {
		contentType, disposition = "application/octet-stream", "attachment"
		// <img> needs the SVG type, and shows the file although it is a download.
		if ext == ".svg" {
			contentType = "image/svg+xml"
		}
	}

	h.Set("Content-Type", contentType)
	if v := mime.FormatMediaType(disposition, map[string]string{"filename": fileName}); v != "" {
		disposition = v
	}
	h.Set("Content-Disposition", disposition)
	h.Set("X-Content-Type-Options", "nosniff")
	// The browser's PDF viewer does not run in a sandbox. A file named .pdf is
	// only ever read as a PDF, because of nosniff.
	if ext != ".pdf" {
		h.Set("Content-Security-Policy", "sandbox")
	}
}

// handleCheckAssetIntegrity: Verify file hash matches DB record.
// 404 asset_not_found when the asset does not exist or belongs to another SOP;
// 404 file_missing when the record exists but the file is gone from disk.
func (s *Server) handleCheckAssetIntegrity(w http.ResponseWriter, r *http.Request) {
	sopID := r.PathValue("sopID")
	if sopID == "" {
		http.Error(w, "missing sopID", http.StatusBadRequest)
		return
	}

	assetID := r.PathValue("assetID")
	if assetID == "" {
		http.Error(w, "missing assetID", http.StatusBadRequest)
		return
	}

	asset, err := s.sopService.GetAssetByID(assetID)
	if err != nil || asset.SOPID != sopID {
		writeJSONError(w, http.StatusNotFound, "asset_not_found", "Asset not found for this SOP.")
		return
	}

	valid, err := s.sopService.VerifyAssetIntegrity(assetID)
	if err != nil {
		if os.IsNotExist(err) {
			writeJSONError(w, http.StatusNotFound, "file_missing", "File missing on disk.")
			return
		}
		writeJSONError(w, http.StatusInternalServerError, "integrity_check_failed", "Integrity check failed.")
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]bool{"hash_valid": valid})
}
