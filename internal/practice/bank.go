package practice

import (
	"bytes"
	"compress/gzip"
	"crypto/rand"
	_ "embed"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"strings"
	"sync"

	"placement-tracker/internal/models"
)

//go:embed topic_bank.json.gz
var embeddedTopicBankGZ []byte

// BankEntry represents one pre-generated topic + structured scenario dossier.
type BankEntry struct {
	ID         string                  `json:"id"`
	ModuleID   models.PracticeModuleID `json:"module_id"`
	ActivityID string                  `json:"activity_id"`
	Difficulty string                  `json:"difficulty,omitempty"`
	Tags       []string                `json:"tags,omitempty"`
	Brief      models.PracticeBrief    `json:"brief"`
}

type topicBankFile struct {
	Version int         `json:"version"`
	Count   int         `json:"count"`
	Entries []BankEntry `json:"entries"`
}

type loadedBank struct {
	entries    []BankEntry
	byActivity map[string][]BankEntry
	byModule   map[models.PracticeModuleID][]BankEntry
	loadErr    error
}

var (
	bankOnce sync.Once
	bankData loadedBank
)

func activityBankKey(modID models.PracticeModuleID, actID string) string {
	return string(modID) + ":" + actID
}

func getBank() (*loadedBank, error) {
	bankOnce.Do(func() {
		zr, err := gzip.NewReader(bytes.NewReader(embeddedTopicBankGZ))
		if err != nil {
			bankData.loadErr = fmt.Errorf("open embedded topic bank: %w", err)
			return
		}
		defer zr.Close()

		var parsed topicBankFile
		if err := json.NewDecoder(zr).Decode(&parsed); err != nil {
			bankData.loadErr = fmt.Errorf("decode embedded topic bank: %w", err)
			return
		}

		bankData.entries = parsed.Entries
		bankData.byActivity = make(map[string][]BankEntry, 24)
		bankData.byModule = make(map[models.PracticeModuleID][]BankEntry, 8)
		for _, e := range parsed.Entries {
			k := activityBankKey(e.ModuleID, e.ActivityID)
			bankData.byActivity[k] = append(bankData.byActivity[k], e)
			bankData.byModule[e.ModuleID] = append(bankData.byModule[e.ModuleID], e)
		}
	})
	return &bankData, bankData.loadErr
}

// BankSize returns the total number of pre-generated scenarios in the embedded bank.
func BankSize() int {
	b, err := getBank()
	if err != nil {
		return 0
	}
	return len(b.entries)
}

// ActivityBankSize returns how many pre-generated scenarios exist for a module+activity.
func ActivityBankSize(modID models.PracticeModuleID, actID string) int {
	b, err := getBank()
	if err != nil {
		return 0
	}
	return len(b.byActivity[activityBankKey(modID, actID)])
}

// PickRandomBriefs randomly selects up to count distinct, non-repeating PracticeBrief
// scenarios from the pre-generated bank for the given module and activity.
// It avoids near-duplicates of avoidTopics, respects difficulty preference when
// possible, and prioritizes entries whose tags align with driveSummary.
func PickRandomBriefs(
	modID models.PracticeModuleID,
	actID string,
	difficulty string,
	driveSummary string,
	avoidTopics []string,
	count int,
) []models.PracticeBrief {
	if count <= 0 {
		count = 3
	}
	b, err := getBank()
	if err != nil || len(b.entries) == 0 {
		return nil
	}

	pool := b.byActivity[activityBankKey(modID, actID)]
	if len(pool) == 0 {
		pool = b.byModule[modID]
	}
	if len(pool) == 0 {
		return nil
	}

	avoidNorm := make(map[string]struct{}, len(avoidTopics))
	for _, a := range avoidTopics {
		if k := normalizeTopicKey(a); k != "" {
			avoidNorm[k] = struct{}{}
		}
	}

	wantDiff := strings.TrimSpace(strings.ToLower(difficulty))
	driveTokens := tokenSet(normalizeTopicKey(driveSummary))

	var tierDiffDrive, tierDiff, tierAny, tierFallback []BankEntry
	for _, entry := range pool {
		normTitle := normalizeTopicKey(entry.Brief.Title)
		if normTitle == "" {
			continue
		}
		diffMatch := wantDiff == "" || strings.ToLower(strings.TrimSpace(entry.Difficulty)) == wantDiff
		nearDup := isNearDuplicate(normTitle, avoidNorm)

		if nearDup {
			tierFallback = append(tierFallback, entry)
			continue
		}
		if diffMatch && len(driveTokens) > 0 && hasDriveTagAffinity(entry, driveTokens) {
			tierDiffDrive = append(tierDiffDrive, entry)
		} else if diffMatch {
			tierDiff = append(tierDiff, entry)
		} else {
			tierAny = append(tierAny, entry)
		}
	}

	tiers := [][]BankEntry{tierDiffDrive, tierDiff, tierAny, tierFallback}
	out := make([]models.PracticeBrief, 0, count)
	pickedNorms := make(map[string]struct{}, count)

	for _, tier := range tiers {
		if len(out) >= count {
			break
		}
		if len(tier) == 0 {
			continue
		}
		shuffled := make([]BankEntry, len(tier))
		copy(shuffled, tier)
		cryptoShuffle(shuffled)

		for _, candidate := range shuffled {
			k := normalizeTopicKey(candidate.Brief.Title)
			if isNearDuplicate(k, pickedNorms) {
				continue
			}
			pickedNorms[k] = struct{}{}
			out = append(out, cloneBrief(candidate.Brief))
			if len(out) >= count {
				break
			}
		}
	}
	return out
}

func hasDriveTagAffinity(entry BankEntry, driveTokens map[string]struct{}) bool {
	for _, t := range entry.Tags {
		for _, tok := range strings.Fields(normalizeTopicKey(t)) {
			if _, ok := driveTokens[tok]; ok {
				return true
			}
		}
	}
	return false
}

func cloneBrief(in models.PracticeBrief) models.PracticeBrief {
	out := in
	if len(in.Constraints) > 0 {
		out.Constraints = append([]string(nil), in.Constraints...)
	}
	return out
}

func cryptoShuffle[T any](items []T) {
	for i := len(items) - 1; i > 0; i-- {
		j := cryptoRandIntn(i + 1)
		items[i], items[j] = items[j], items[i]
	}
}

func cryptoRandIntn(n int) int {
	if n <= 1 {
		return 0
	}
	var buf [8]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return 0
	}
	v := binary.LittleEndian.Uint64(buf[:])
	return int(v % uint64(n))
}
