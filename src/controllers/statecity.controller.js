import { State, City } from 'country-state-city';
import { asyncHandler } from '../utils/asyncHandler.js';
import ApiResponse from '../utils/ApiResponse.js';


/**
 * 🇮🇳 Get all Indian States
 * Query Params:
 * ?search=kar
 */
const getIndianStates = asyncHandler(async (req, res) => {
    try {
        const { search = '' } = req.query;

        let states = State.getStatesOfCountry('IN');

        // Search filter
        if (search.trim()) {
            states = states.filter(state =>
                state.name.toLowerCase().includes(search.toLowerCase())
            );
        }

        // Format response for Flutter
        const formattedStates = states.map(state => ({
            name: state.name,
            code: state.isoCode,
        }));

        return res.status(200).json(
            ApiResponse.success(
                formattedStates,
                "Indian states fetched successfully"
            )
        );
    } catch (error) {
        console.error("❌ Error fetching states:", error);
        return res.status(500).json(
            ApiResponse.error("Failed to fetch states", error.message)
        );
    }
});

/**
 * 🏙️ Get all Cities of a State
 * Query Params:
 * ?search=bang
 */
const getCitiesByState = asyncHandler(async (req, res) => {
    try {
        const { stateCode } = req.params;
        const { search = '' } = req.query;

        if (!stateCode) {
            return res.status(400).json(
                ApiResponse.error("State code is required")
            );
        }

        let cities = City.getCitiesOfState('IN', stateCode.toUpperCase());

        // Search filter
        if (search.trim()) {
            cities = cities.filter(city =>
                city.name.toLowerCase().includes(search.toLowerCase())
            );
        }

        if (!cities || cities.length === 0) {
            return res.status(404).json(
                ApiResponse.error("No cities found")
            );
        }

        // Format response for Flutter
        const formattedCities = cities.map(city => ({
            name: city.name,
        }));

        return res.status(200).json(
            ApiResponse.success(
                formattedCities,
                "Cities fetched successfully"
            )
        );
    } catch (error) {
        console.error("❌ Error fetching cities:", error);
        return res.status(500).json(
            ApiResponse.error("Failed to fetch cities", error.message)
        );
    }
});

export const locationController = {
    getIndianStates,
    getCitiesByState,
};
