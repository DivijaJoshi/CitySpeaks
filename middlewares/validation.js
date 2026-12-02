import AppError from '../utils/AppError.js';

//function to format array elements seperated by comma
const formatString = (arr) => {
    return arr.join(', ');
};

//validate middleware
const validate = (schema) => {
    return (req, res, next) => {
        if (!schema) {
            throw new AppError('Schema is required', 400);
        }

        const { allowedFields, requiredFields } = schema;

        if (allowedFields?.length > 0) {
            for (const i in req.body) {
                if (!allowedFields.includes(i)) {
                    const str = formatString(allowedFields);
                    throw new AppError(
                        `Invalid field ${i}, Only ${str} are allowed in request body`,
                        400,
                    );
                }
            }
        }

        if (requiredFields?.length > 0) {
            const missingFields = [];
            for (const i of requiredFields) {
                let found = false;
                for (const j in req.body) {
                    if (i === j) {
                        found = true;
                        break;
                    }
                }
                if (found === false) {
                    missingFields.push(i);
                }
            }

            if (missingFields.length > 0) {
                const str = formatString(missingFields);
                throw new AppError(`Missing required fields ${str}`, 400);
            }
        }

        next();
    };
};

export default validate;
